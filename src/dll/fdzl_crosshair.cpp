// fdzl_crosshair.cpp — FDZL D3D11 Proxy DLL (crosshair overlay)
// Build: clang -shared -o fdzl_crosshair.dll fdzl_crosshair.cpp -I<include> -L<lib> -ld3d11 -ldxgi -ld3dcompiler -O2
//
// Loaded by the game as d3d11.dll. Forwards D3D11CreateDevice /
// D3D11CreateDeviceAndSwapChain / D3D11CreateDeviceAndSwapChain1 /
// D3D11CreateDeviceAndSwapChain2 to the real system d3d11.dll, hooks
// IDXGISwapChain::Present (vtable index 11) and draws the crosshair on top.
//
// Live config: polls fdzl_crosshair.json mtime every 500 ms.
// The launcher writes a new JSON to enable/disable or change the design.

#include <windows.h>
#include <dxgi.h>
#include <dxgi1_4.h>
#include <d3d11.h>
#include <d3dcompiler.h>
#include <stdio.h>
#include <string.h>

// ── Globals ────────────────────────────────────────────────────────────────
static HMODULE g_realD3D11 = nullptr;
static ID3D11Device* g_device = nullptr;
static ID3D11DeviceContext* g_context = nullptr;
static ID3D11VertexShader* g_vs = nullptr;
static ID3D11PixelShader* g_ps = nullptr;
static ID3D11Buffer* g_cb = nullptr;
static ID3D11RasterizerState* g_rs = nullptr;
static ID3D11BlendState* g_blend = nullptr;
static ID3D11Texture2D* g_pixels = nullptr;
static ID3D11ShaderResourceView* g_pixelView = nullptr;
static bool g_ready = false;
static UINT g_width = 1920, g_height = 1080;

constexpr UINT kRasterSize = 64;
struct CrosshairConfig {
    int shape;      // Cross, dot, circle, chevron, or raster.
    float size, gap, thickness, stretch;
    float r, g, b, opacity;
    bool outline;
    bool enabled;
    float chevronHeight;
    BYTE pixels[kRasterSize * kRasterSize * 4];
};
static const CrosshairConfig kDefaultConfig = { 0, 10, 4, 2, 100, 0.96f, 0.96f, 0.96f, 1.0f, true, true, 4, {} };
static CrosshairConfig g_cfg = kDefaultConfig;
static SRWLOCK g_configLock = SRWLOCK_INIT;
static UINT g_configRevision = 1;
static UINT g_uploadedRevision = 0;

// ── Live config state ──────────────────────────────────────────────────────
static char g_configPath[MAX_PATH] = {};
static FILETIME g_lastMtime = {};
static bool g_mtimeInit = false;
static HANDLE g_configThread = nullptr;
static volatile bool g_threadRunning = false;

// ── Config field parser ────────────────────────────────────────────────────
static int hexDigit(char value) {
    if (value >= '0' && value <= '9') return value - '0';
    if (value >= 'a' && value <= 'f') return value - 'a' + 10;
    return -1;
}

static void parseFields(const char* buf, CrosshairConfig* cfg) {
    auto key = [&](const char* k) -> const char* {
        char pat[64]; snprintf(pat, sizeof(pat), "\"%s\"", k);
        const char* p = strstr(buf, pat);
        if (!p) return nullptr;
        p = strchr(p + strlen(pat), ':');
        return p ? p + 1 : nullptr;
    };
    const char* v;
    if ((v = key("shape")))     cfg->shape = atoi(v);
    if ((v = key("size")))      cfg->size = (float)atof(v);
    if ((v = key("gap")))       cfg->gap = (float)atof(v);
    if ((v = key("thickness"))) cfg->thickness = (float)atof(v);
    if ((v = key("stretch")))   cfg->stretch = (float)atof(v);
    if ((v = key("chevronHeight"))) cfg->chevronHeight = (float)atof(v);
    if ((v = key("r")))         cfg->r = (float)atof(v);
    if ((v = key("g")))         cfg->g = (float)atof(v);
    if ((v = key("b")))         cfg->b = (float)atof(v);
    if ((v = key("opacity")))   cfg->opacity = (float)atof(v);
    if (strstr(buf, "\"outline\": false")) cfg->outline = false;
    if (strstr(buf, "\"enabled\": false")) cfg->enabled = false;
    if (cfg->shape != 4) return;

    const char* start = key("pixels");
    if (start) start = strchr(start, '"');
    const char* end = start ? strchr(++start, '"') : nullptr;
    if (!end || end - start != sizeof(cfg->pixels) * 2) {
        cfg->enabled = false;
        return;
    }
    for (auto& pixel : cfg->pixels) {
        const int high = hexDigit(*start++);
        const int low = hexDigit(*start++);
        if (high < 0 || low < 0) {
            cfg->enabled = false;
            return;
        }
        pixel = (BYTE)(high * 16 + low);
    }
}

// ── Full config loader ─────────────────────────────────────────────────────
static void loadConfig(const char* path) {
    FILE* f = fopen(path, "rb");
    if (!f) return;
    fseek(f, 0, SEEK_END);
    long len = ftell(f);
    fseek(f, 0, SEEK_SET);
    if (len <= 0 || len > 65536) { fclose(f); return; }
    char* buf = (char*)malloc(len + 1);
    if (!buf) { fclose(f); return; }
    const size_t read = fread(buf, 1, len, f);
    buf[read] = 0;
    fclose(f);

    if (read == (size_t)len) {
        CrosshairConfig cfg = kDefaultConfig;
        parseFields(buf, &cfg);
        AcquireSRWLockExclusive(&g_configLock);
        g_cfg = cfg;
        ++g_configRevision;
        ReleaseSRWLockExclusive(&g_configLock);
    }
    free(buf);
}

// ── Mtime check ────────────────────────────────────────────────────────────
static void checkConfigMtime() {
    WIN32_FILE_ATTRIBUTE_DATA attrs;
    if (!GetFileAttributesExA(g_configPath, GetFileExInfoStandard, &attrs)) return;
    if (!g_mtimeInit) {
        g_lastMtime = attrs.ftLastWriteTime;
        g_mtimeInit = true;
        loadConfig(g_configPath);
        return;
    }
    if (memcmp(&attrs.ftLastWriteTime, &g_lastMtime, sizeof(FILETIME)) == 0) return;
    g_lastMtime = attrs.ftLastWriteTime;
    loadConfig(g_configPath);
}

// ── Config thread (mtime polling) ──────────────────────────────────────────
static DWORD WINAPI configThread(LPVOID) {
    while (g_threadRunning) {
        Sleep(500);
        checkConfigMtime();
    }
    return 0;
}

// ── HLSL shader (full-screen triangle, pixel-space math) ──────────────────
static const char* kShader = R"SHADER(
cbuffer XhairCB : register(b0) {
    float4 p0; // size, gap, thickness, stretch/100
    float4 p1; // r, g, b, opacity
    float4 p2; // shape, outline, chevron height, 0
    float4 p3; // width, height, 0, 0
};
Texture2D<float4> raster : register(t0);
struct VSOut { float4 pos : SV_Position; float2 uv : TEXCOORD0; };

VSOut VS(uint id : SV_VertexID) {
    VSOut o;
    o.uv  = float2((id==2)?2.0:0.0, (id==1)?2.0:0.0);
    o.pos = float4(o.uv*float2(2.0,-2.0)+float2(-1.0,1.0), 0, 1);
    return o;
}

float4 PS(VSOut i) : SV_Target {
    float2 px = i.pos.xy;
    float2 c  = p3.xy * 0.5;
    if (p2.x > 3.5) {
        int2 pixel = int2(floor(px) - floor(c)) + 32;
        if (any(pixel < 0) || any(pixel >= 64)) return float4(0, 0, 0, 0);
        float4 ink = raster.Load(int3(pixel, 0));
        return float4(ink.rgb, ink.a * p1.a);
    }
    float2 d  = px - c;
    float ax  = abs(d.x), ay = abs(d.y);
    float th  = p0.z * 0.5;
    float lx  = p0.x * p0.w + p0.y;
    float ly  = p0.x + p0.y;
    float a   = 0.0;
    float3 col = p1.rgb;
    const float3 borderColor = float3(0.03, 0.03, 0.03);

    if (p2.x < 0.5) {                       // cross
        bool h = (ax>=p0.y)&&(ax<lx)&&(ay<th);
        bool v = (ay>=p0.y)&&(ay<ly)&&(ax<th);
        if (h||v) a = p1.a;
        if (p2.y>0.5 && !h && !v) {
            float ot = th+1.0;
            bool ho=(ax>=p0.y-1.0)&&(ax<lx+1.0)&&(ay<ot)&&(ay>=th);
            bool vo=(ay>=p0.y-1.0)&&(ay<ly+1.0)&&(ax<ot)&&(ax>=th);
            if (ho||vo){ a=p1.a*0.5; col=borderColor; }
        }
    } else if (p2.x < 1.5) {               // dot
        float rd = p0.x*0.5, dist = length(d);
        if (dist<=rd) a = p1.a;
        if (p2.y>0.5 && dist>rd && dist<=rd+1.5){ a=p1.a*0.5; col=borderColor; }
    } else if (p2.x < 2.5) {              // circle
        float rd = p0.x, dist = length(d);
        float inr = rd-th, outr = rd+th;
        if (dist>=inr && dist<=outr) a = p1.a;
        if (p2.y>0.5 && a == 0.0 && dist>=inr-1.5 && dist<=outr+1.5){ a=p1.a*0.5; col=borderColor; }
    } else {                               // chevron
        float2 position = float2(ax, d.y);
        float2 arm = float2(p0.x * 0.5, p2.z);
        float along = saturate(dot(position, arm) / max(dot(arm, arm), 0.0001));
        float edge = length(position - along * arm) - th;
        float fill = saturate(0.5 - edge);
        float border = p2.y > 0.5 ? saturate(1.5 - edge) - fill : 0.0;
        a = (fill + border) * p1.a;
        if (a > 0.0) col = (fill * col + border * borderColor) / (fill + border);
    }
    return float4(col, a);
}
)SHADER";

// ── Init graphics pipeline (SEH-protected so a shader failure can't kill the game) ──
static void initGraphics(ID3D11Device* dev) {
    if (!dev || g_ready) return;
        ID3DBlob *vs=nullptr, *ps=nullptr, *err=nullptr;
        if (FAILED(D3DCompile(kShader, strlen(kShader), nullptr, nullptr, nullptr,
                "VS","vs_5_0",0,0,&vs,&err))) { if(err)err->Release(); return; }
        if (err){err->Release();err=nullptr;}
        if (FAILED(D3DCompile(kShader, strlen(kShader), nullptr, nullptr, nullptr,
                "PS","ps_5_0",0,0,&ps,&err))) { if(err)err->Release(); vs->Release(); return; }
        if (err) err->Release();
        if (FAILED(dev->CreateVertexShader(vs->GetBufferPointer(),vs->GetBufferSize(),nullptr,&g_vs))){
            vs->Release();ps->Release();return;}
        if (FAILED(dev->CreatePixelShader(ps->GetBufferPointer(),ps->GetBufferSize(),nullptr,&g_ps))){
            vs->Release();ps->Release();g_vs->Release();return;}
        vs->Release();ps->Release();

        D3D11_BUFFER_DESC cbd={};
        cbd.ByteWidth=64; cbd.Usage=D3D11_USAGE_DYNAMIC;
        cbd.BindFlags=D3D11_BIND_CONSTANT_BUFFER; cbd.CPUAccessFlags=D3D11_CPU_ACCESS_WRITE;
        if (FAILED(dev->CreateBuffer(&cbd,nullptr,&g_cb))) return;

        D3D11_RASTERIZER_DESC rsd={};
        rsd.FillMode=D3D11_FILL_SOLID; rsd.CullMode=D3D11_CULL_NONE; rsd.DepthClipEnable=false;
        if (FAILED(dev->CreateRasterizerState(&rsd,&g_rs))) return;

        D3D11_BLEND_DESC blend = {};
        auto& target = blend.RenderTarget[0];
        target.BlendEnable = TRUE;
        target.SrcBlend = D3D11_BLEND_SRC_ALPHA;
        target.DestBlend = D3D11_BLEND_INV_SRC_ALPHA;
        target.BlendOp = D3D11_BLEND_OP_ADD;
        target.SrcBlendAlpha = D3D11_BLEND_ZERO;
        target.DestBlendAlpha = D3D11_BLEND_ONE;
        target.BlendOpAlpha = D3D11_BLEND_OP_ADD;
        target.RenderTargetWriteMask = D3D11_COLOR_WRITE_ENABLE_ALL;
        if (FAILED(dev->CreateBlendState(&blend, &g_blend))) return;

        D3D11_TEXTURE2D_DESC pixels = {};
        pixels.Width = pixels.Height = kRasterSize;
        pixels.ArraySize = pixels.MipLevels = pixels.SampleDesc.Count = 1;
        pixels.Format = DXGI_FORMAT_R8G8B8A8_UNORM;
        pixels.BindFlags = D3D11_BIND_SHADER_RESOURCE;
        if (FAILED(dev->CreateTexture2D(&pixels, nullptr, &g_pixels))) return;
        if (FAILED(dev->CreateShaderResourceView(g_pixels, nullptr, &g_pixelView))) return;
        g_ready = true;
}

// ── Draw crosshair (save/restore pipeline state) ───────────────────────────
static void drawCrosshair(ID3D11DeviceContext* ctx) {
    if (!g_ready || !ctx) return;
    AcquireSRWLockShared(&g_configLock);
    const CrosshairConfig cfg = g_cfg;
    const UINT revision = g_configRevision;
    ReleaseSRWLockShared(&g_configLock);
    if (!cfg.enabled) return;

    D3D11_MAPPED_SUBRESOURCE m;
    if (FAILED(ctx->Map(g_cb,0,D3D11_MAP_WRITE_DISCARD,0,&m))) return;
    const float constants[] = {
        cfg.size, cfg.gap, cfg.thickness, cfg.stretch / 100.0f,
        cfg.r, cfg.g, cfg.b, cfg.opacity,
        (float)cfg.shape, cfg.outline ? 1.0f : 0.0f, cfg.chevronHeight, 0,
        (float)g_width, (float)g_height, 0, 0,
    };
    memcpy(m.pData, constants, sizeof(constants));
    ctx->Unmap(g_cb,0);
    if (cfg.shape == 4 && g_uploadedRevision != revision) {
        ctx->UpdateSubresource(g_pixels, 0, nullptr, cfg.pixels, kRasterSize * 4, 0);
        g_uploadedRevision = revision;
    }

    ID3D11RasterizerState* oRS=nullptr; ctx->RSGetState(&oRS);
    ID3D11PixelShader*    oPS=nullptr; ctx->PSGetShader(&oPS,nullptr,nullptr);
    ID3D11VertexShader*   oVS=nullptr; ctx->VSGetShader(&oVS,nullptr,nullptr);
    ID3D11InputLayout*    oIL=nullptr; ctx->IAGetInputLayout(&oIL);
    D3D11_PRIMITIVE_TOPOLOGY oTopology;
    ctx->IAGetPrimitiveTopology(&oTopology);
    ID3D11BlendState* oBlend = nullptr;
    FLOAT oBlendFactor[4];
    UINT oSampleMask;
    ctx->OMGetBlendState(&oBlend, oBlendFactor, &oSampleMask);
    ID3D11ShaderResourceView* oPixels = nullptr;
    ctx->PSGetShaderResources(0, 1, &oPixels);
    ID3D11Buffer* oCB = nullptr;
    ctx->PSGetConstantBuffers(0, 1, &oCB);
    ID3D11Buffer* oVB=nullptr; UINT oStr=0,oOff=0;
    ctx->IAGetVertexBuffers(0,1,&oVB,&oStr,&oOff);

    ctx->IASetInputLayout(nullptr);
    ctx->IASetPrimitiveTopology(D3D11_PRIMITIVE_TOPOLOGY_TRIANGLELIST);
    ctx->VSSetShader(g_vs,nullptr,0);
    ctx->PSSetShader(g_ps,nullptr,0);
    ctx->RSSetState(g_rs);
    ctx->OMSetBlendState(g_blend, nullptr, 0xffffffff);
    ctx->PSSetShaderResources(0, 1, &g_pixelView);
    ID3D11Buffer* bufs[1]={g_cb};
    ctx->PSSetConstantBuffers(0,1,bufs);
    ctx->Draw(3,0);

    ctx->IASetInputLayout(oIL);
    ctx->IASetPrimitiveTopology(oTopology);
    ID3D11Buffer* vbs[1]={oVB};
    ctx->IASetVertexBuffers(0,1,vbs,&oStr,&oOff);
    ctx->VSSetShader(oVS,nullptr,0);
    ctx->PSSetShader(oPS,nullptr,0);
    ctx->RSSetState(oRS);
    ctx->OMSetBlendState(oBlend, oBlendFactor, oSampleMask);
    ctx->PSSetShaderResources(0, 1, &oPixels);
    ctx->PSSetConstantBuffers(0, 1, &oCB);
    if (oBlend) oBlend->Release();
    if (oPixels) oPixels->Release();
    if (oCB) oCB->Release();
    if(oRS)oRS->Release(); if(oPS)oPS->Release();
    if(oVS)oVS->Release(); if(oIL)oIL->Release(); if(oVB)oVB->Release();
}

// ── Hook IDXGISwapChain::Present (vtable index 11) ─────────────────────────
// IDXGISwapChain vtable:
//   0  QueryInterface    1  AddRef             2  Release
//   3  SetPrivateData    4  SetPrivateDataIF   5  GetPrivateData
//   6  GetParent         7  GetDevice          8  GetBuffer
//   9  SetFullscreenState 10 GetFullscreenState 11 Present
//   12 GetDesc           13 ResizeBuffers      14 ResizeTarget
//   15 PresentOnRelease
typedef HRESULT (STDMETHODCALLTYPE *fnPresent)(IDXGISwapChain*,UINT,UINT);
static fnPresent g_origPresent = nullptr;

static HRESULT STDMETHODCALLTYPE hookPresent(IDXGISwapChain* sc, UINT si, UINT fl) {
    if (sc) {
        DXGI_SWAP_CHAIN_DESC desc;
        if (SUCCEEDED(sc->GetDesc(&desc))) {
            g_width = desc.BufferDesc.Width;
            g_height = desc.BufferDesc.Height;
        }
    }
    drawCrosshair(g_context);
    return g_origPresent(sc, si, fl);
}

static void hookSwapChain(IDXGISwapChain* sc) {
    if (!sc || g_origPresent) return;
    void** vt = *(void***)sc;
    g_origPresent = (fnPresent)vt[11];
    vt[11] = (void*)hookPresent;
}

// ── Load real d3d11.dll by full system path ────────────────────────────────
typedef HRESULT (WINAPI *fnCreateDev)(IDXGIAdapter*,D3D_DRIVER_TYPE,HMODULE,UINT,
    const D3D_FEATURE_LEVEL*,UINT,UINT,ID3D11Device**,D3D_FEATURE_LEVEL*,ID3D11DeviceContext**);
typedef HRESULT (WINAPI *fnCreateDevSC)(IDXGIAdapter*,D3D_DRIVER_TYPE,HMODULE,UINT,
    const D3D_FEATURE_LEVEL*,UINT,UINT,const DXGI_SWAP_CHAIN_DESC*,
    IDXGISwapChain**,ID3D11Device**,D3D_FEATURE_LEVEL*,ID3D11DeviceContext**);
typedef HRESULT (WINAPI *fnCreateDevSC1)(IDXGIAdapter1*,D3D_DRIVER_TYPE,HMODULE,UINT,
    const D3D_FEATURE_LEVEL*,UINT,UINT,const DXGI_SWAP_CHAIN_DESC1*,
    const DXGI_SAMPLE_DESC*,UINT,IDXGIAdapter1**,ID3D11Device**,
    D3D_FEATURE_LEVEL*,ID3D11DeviceContext**,IDXGISwapChain1**);
typedef HRESULT (WINAPI *fnCreateDevSC2)(IDXGIAdapter1*,D3D_DRIVER_TYPE,HMODULE,UINT,
    const D3D_FEATURE_LEVEL*,UINT,UINT,const DXGI_SWAP_CHAIN_DESC1*,
    const DXGI_SAMPLE_DESC*,UINT,IDXGIAdapter1**,ID3D11Device**,
    D3D_FEATURE_LEVEL*,ID3D11DeviceContext**,IDXGISwapChain2**);
typedef HRESULT (WINAPI *fnCreateDevSC3)(IDXGIAdapter1*,D3D_DRIVER_TYPE,HMODULE,UINT,
    const D3D_FEATURE_LEVEL*,UINT,UINT,const DXGI_SWAP_CHAIN_DESC1*,
    const DXGI_SAMPLE_DESC*,UINT,IDXGIAdapter1**,ID3D11Device**,
    D3D_FEATURE_LEVEL*,ID3D11DeviceContext**,IDXGISwapChain**);
typedef HRESULT (WINAPI *fnCreateInfoQueue)(ID3D11InfoQueue**);
typedef HRESULT (WINAPI *fnSerializeState)(ID3D11DeviceContext*,void**,UINT*);
typedef HRESULT (WINAPI *fnDeSerializeState)(ID3D11Device*,void*,UINT,void**);
typedef HRESULT (WINAPI *fnIsSupported)(UINT);
typedef HRESULT (WINAPI *fnCreateDeviceInfo)(IDXGIAdapter*,D3D_DRIVER_TYPE,
    HMODULE,UINT,const D3D_FEATURE_LEVEL*,UINT,UINT,UINT,UINT,UINT,
    UINT,UINT,UINT,UINT,UINT,UINT,UINT,UINT,UINT,UINT,UINT,UINT);
typedef HRESULT (WINAPI *fnIs11On12)(UINT*);
typedef HRESULT (WINAPI *fnEnableMSQL)(UINT);
typedef HRESULT (WINAPI *fnGetMSQL)(UINT,UINT*);
static fnCreateDev    g_realCreateDev = nullptr;
static fnCreateDevSC  g_realCreateDevSC = nullptr;
static fnCreateDevSC1 g_realCreateDevSC1 = nullptr;
static fnCreateDevSC2 g_realCreateDevSC2 = nullptr;
static fnCreateDevSC3 g_realCreateDevSC3 = nullptr;
static fnCreateInfoQueue g_realCreateInfoQueue = nullptr;
static fnSerializeState g_realSerializeState = nullptr;
static fnDeSerializeState g_realDeSerializeState = nullptr;
static fnIsSupported g_realIsSupported = nullptr;
static fnCreateDeviceInfo g_realCreateDeviceInfo = nullptr;
static fnIs11On12 g_realIs11On12 = nullptr;
static fnEnableMSQL g_realEnableMSQL = nullptr;
static fnGetMSQL g_realGetMSQL = nullptr;

static void loadReal() {
    if (g_realD3D11) return;
    char sys[MAX_PATH]; GetSystemDirectoryA(sys, MAX_PATH);
    char full[MAX_PATH]; snprintf(full, MAX_PATH, "%s\\d3d11.dll", sys);
    g_realD3D11 = LoadLibraryA(full);
    if (!g_realD3D11) return;
    g_realCreateDev    = (fnCreateDev)    GetProcAddress(g_realD3D11, "D3D11CreateDevice");
    g_realCreateDevSC  = (fnCreateDevSC)  GetProcAddress(g_realD3D11, "D3D11CreateDeviceAndSwapChain");
    g_realCreateDevSC1 = (fnCreateDevSC1) GetProcAddress(g_realD3D11, "D3D11CreateDeviceAndSwapChain1");
    g_realCreateDevSC2 = (fnCreateDevSC2) GetProcAddress(g_realD3D11, "D3D11CreateDeviceAndSwapChain2");
    g_realCreateDevSC3 = (fnCreateDevSC3) GetProcAddress(g_realD3D11, "D3D11CreateDeviceAndSwapChain3");
    g_realCreateInfoQueue = (fnCreateInfoQueue) GetProcAddress(g_realD3D11, "D3D11CreateInfoQueue");
    g_realSerializeState = (fnSerializeState) GetProcAddress(g_realD3D11, "D3D11SerializeState");
    g_realDeSerializeState = (fnDeSerializeState) GetProcAddress(g_realD3D11, "D3D11DeSerializeState");
    g_realIsSupported = (fnIsSupported) GetProcAddress(g_realD3D11, "D3D11IsSupported");
    g_realCreateDeviceInfo = (fnCreateDeviceInfo) GetProcAddress(g_realD3D11, "D3D11CreateDeviceInfo");
    g_realIs11On12 = (fnIs11On12) GetProcAddress(g_realD3D11, "D3D11Is11On12Supported");
    g_realEnableMSQL = (fnEnableMSQL) GetProcAddress(g_realD3D11, "D3D11EnableStandardMultisampleQualityLevels");
    g_realGetMSQL = (fnGetMSQL) GetProcAddress(g_realD3D11, "D3D11GetMultisampleQualityLevels");
}

// ── Lazy init (called on first export, NOT in DllMain) ─────────────────────
// Creating a thread during DLL_PROCESS_ATTACH is dangerous: the thread runs
// while the loader lock is still held.  We defer loadConfig + CreateThread
// to the first D3D11CreateDevice* call, by which time the loader is free.
static volatile LONG g_lazyInit = 0;

static void lazyInit() {
    if (InterlockedCompareExchange(&g_lazyInit, 1, 0) != 0) return;
    loadConfig(g_configPath);
    g_threadRunning = true;
    g_configThread = CreateThread(nullptr, 0, configThread, nullptr, 0, nullptr);
}

// ── DllMain (minimal: only loadReal + path setup) ──────────────────────────
BOOL WINAPI DllMain(HINSTANCE h, DWORD reason, LPVOID) {
    if (reason == DLL_PROCESS_ATTACH) {
        DisableThreadLibraryCalls(h);
        loadReal();
        char path[MAX_PATH];
        GetModuleFileNameA(h, path, MAX_PATH);
        char* s = strrchr(path, '\\');
        if (s) { *s = 0; strcat_s(path, MAX_PATH, "\\fdzl_crosshair.json"); }
        strncpy_s(g_configPath, MAX_PATH, path, _TRUNCATE);
    }
    if (reason == DLL_PROCESS_DETACH) {
        g_threadRunning = false;
        if (g_configThread) {
            WaitForSingleObject(g_configThread, 2000);
            CloseHandle(g_configThread);
            g_configThread = nullptr;
        }
    }
    return TRUE;
}

// ── Exports ────────────────────────────────────────────────────────────────
extern "C" {

HRESULT WINAPI D3D11CreateDevice(
    IDXGIAdapter* pAdapter, D3D_DRIVER_TYPE DriverType, HMODULE SoftwareDevice,
    UINT Flags, const D3D_FEATURE_LEVEL* pLevels, UINT LevelCount,
    UINT SDKVersion, ID3D11Device** ppDevice, D3D_FEATURE_LEVEL* pLevel,
    ID3D11DeviceContext** ppCtx)
{
    loadReal();
    lazyInit();
    if (!g_realCreateDev) return E_FAIL;
    HRESULT hr = g_realCreateDev(pAdapter,DriverType,SoftwareDevice,Flags,
        pLevels,LevelCount,SDKVersion,ppDevice,pLevel,ppCtx);
    if (SUCCEEDED(hr) && ppDevice && *ppDevice) {
        g_device = *ppDevice;
        g_context = (ppCtx && *ppCtx) ? *ppCtx : nullptr;
        if (!g_context) g_device->GetImmediateContext(&g_context);
        initGraphics(g_device);
    }
    return hr;
}

HRESULT WINAPI D3D11CreateDeviceAndSwapChain(
    IDXGIAdapter* pAdapter, D3D_DRIVER_TYPE DriverType, HMODULE SoftwareDevice,
    UINT Flags, const D3D_FEATURE_LEVEL* pLevels, UINT LevelCount,
    UINT SDKVersion, const DXGI_SWAP_CHAIN_DESC* pSCDesc,
    IDXGISwapChain** ppSC, ID3D11Device** ppDevice,
    D3D_FEATURE_LEVEL* pLevel, ID3D11DeviceContext** ppCtx)
{
    loadReal();
    lazyInit();
    if (!g_realCreateDevSC) return E_FAIL;
    HRESULT hr = g_realCreateDevSC(pAdapter,DriverType,SoftwareDevice,Flags,
        pLevels,LevelCount,SDKVersion,pSCDesc,ppSC,ppDevice,pLevel,ppCtx);
    if (SUCCEEDED(hr) && ppDevice && *ppDevice) {
        g_device = *ppDevice;
        g_context = (ppCtx && *ppCtx) ? *ppCtx : nullptr;
        if (!g_context) g_device->GetImmediateContext(&g_context);
        initGraphics(g_device);
        if (ppSC && *ppSC) hookSwapChain(*ppSC);
    }
    return hr;
}

HRESULT WINAPI D3D11CreateDeviceAndSwapChain1(
    IDXGIAdapter1* pAdapter, D3D_DRIVER_TYPE DriverType, HMODULE SoftwareDevice,
    UINT Flags, const D3D_FEATURE_LEVEL* pLevels, UINT LevelCount,
    UINT SDKVersion, const DXGI_SWAP_CHAIN_DESC1* pSCDesc,
    const DXGI_SAMPLE_DESC* pSampleDesc, UINT SwapChainFlags,
    IDXGIAdapter1** ppAdapter, ID3D11Device** ppDevice,
    D3D_FEATURE_LEVEL* pLevel, ID3D11DeviceContext** ppCtx,
    IDXGISwapChain1** ppSC)
{
    loadReal();
    lazyInit();
    if (!g_realCreateDevSC1) return E_FAIL;
    HRESULT hr = g_realCreateDevSC1(pAdapter,DriverType,SoftwareDevice,Flags,
        pLevels,LevelCount,SDKVersion,pSCDesc,pSampleDesc,SwapChainFlags,
        ppAdapter,ppDevice,pLevel,ppCtx,ppSC);
    if (SUCCEEDED(hr) && ppDevice && *ppDevice) {
        g_device = *ppDevice;
        g_context = (ppCtx && *ppCtx) ? *ppCtx : nullptr;
        if (!g_context) g_device->GetImmediateContext(&g_context);
        initGraphics(g_device);
        if (ppSC && *ppSC) hookSwapChain(*ppSC);
    }
    return hr;
}

HRESULT WINAPI D3D11CreateDeviceAndSwapChain2(
    IDXGIAdapter1* pAdapter, D3D_DRIVER_TYPE DriverType, HMODULE SoftwareDevice,
    UINT Flags, const D3D_FEATURE_LEVEL* pLevels, UINT LevelCount,
    UINT SDKVersion, const DXGI_SWAP_CHAIN_DESC1* pSCDesc,
    const DXGI_SAMPLE_DESC* pSampleDesc, UINT SwapChainFlags,
    IDXGIAdapter1** ppAdapter, ID3D11Device** ppDevice,
    D3D_FEATURE_LEVEL* pLevel, ID3D11DeviceContext** ppCtx,
    IDXGISwapChain2** ppSC)
{
    loadReal();
    lazyInit();
    if (!g_realCreateDevSC2) return E_FAIL;
    HRESULT hr = g_realCreateDevSC2(pAdapter,DriverType,SoftwareDevice,Flags,
        pLevels,LevelCount,SDKVersion,pSCDesc,pSampleDesc,SwapChainFlags,
        ppAdapter,ppDevice,pLevel,ppCtx,ppSC);
    if (SUCCEEDED(hr) && ppDevice && *ppDevice) {
        g_device = *ppDevice;
        g_context = (ppCtx && *ppCtx) ? *ppCtx : nullptr;
        if (!g_context) g_device->GetImmediateContext(&g_context);
        initGraphics(g_device);
        if (ppSC && *ppSC) hookSwapChain(*ppSC);
    }
    return hr;
}

HRESULT WINAPI D3D11CreateDeviceAndSwapChain3(
    IDXGIAdapter1* pAdapter, D3D_DRIVER_TYPE DriverType, HMODULE SoftwareDevice,
    UINT Flags, const D3D_FEATURE_LEVEL* pLevels, UINT LevelCount,
    UINT SDKVersion, const DXGI_SWAP_CHAIN_DESC1* pSCDesc,
    const DXGI_SAMPLE_DESC* pSampleDesc, UINT SwapChainFlags,
    IDXGIAdapter1** ppAdapter, ID3D11Device** ppDevice,
    D3D_FEATURE_LEVEL* pLevel, ID3D11DeviceContext** ppCtx,
    IDXGISwapChain** ppSC)
{
    loadReal();
    lazyInit();
    if (!g_realCreateDevSC3) return E_FAIL;
    HRESULT hr = g_realCreateDevSC3(pAdapter,DriverType,SoftwareDevice,Flags,
        pLevels,LevelCount,SDKVersion,pSCDesc,pSampleDesc,SwapChainFlags,
        ppAdapter,ppDevice,pLevel,ppCtx,ppSC);
    if (SUCCEEDED(hr) && ppDevice && *ppDevice) {
        g_device = *ppDevice;
        g_context = (ppCtx && *ppCtx) ? *ppCtx : nullptr;
        if (!g_context) g_device->GetImmediateContext(&g_context);
        initGraphics(g_device);
        if (ppSC && *ppSC) hookSwapChain(*ppSC);
    }
    return hr;
}

HRESULT WINAPI D3D11CreateInfoQueue(ID3D11InfoQueue** ppQueue)
{
    loadReal();
    if (!g_realCreateInfoQueue) return E_FAIL;
    return g_realCreateInfoQueue(ppQueue);
}

HRESULT WINAPI D3D11SerializeState(ID3D11DeviceContext* pContext, void** ppBlobs, UINT* pNumElements)
{
    loadReal();
    if (!g_realSerializeState) return E_FAIL;
    return g_realSerializeState(pContext, ppBlobs, pNumElements);
}

HRESULT WINAPI D3D11DeSerializeState(ID3D11Device* pDevice, void* pBlob, UINT NumElements, void** ppObjects)
{
    loadReal();
    if (!g_realDeSerializeState) return E_FAIL;
    return g_realDeSerializeState(pDevice, pBlob, NumElements, ppObjects);
}

HRESULT WINAPI D3D11IsSupported(UINT Feature)
{
    loadReal();
    if (!g_realIsSupported) return E_FAIL;
    return g_realIsSupported(Feature);
}

HRESULT WINAPI D3D11CreateDeviceInfo(
    IDXGIAdapter* pAdapter, D3D_DRIVER_TYPE DriverType, HMODULE SoftwareDevice,
    UINT Flags, const D3D_FEATURE_LEVEL* pLevel, UINT LevelCount,
    UINT SDKVersion, UINT CreateDeviceFlags, UINT SwapChainFlags,
    UINT BufferCount, UINT BufferWidth, UINT BufferHeight,
    DXGI_FORMAT BufferFormat, UINT SampleCount, UINT Quality,
    UINT OutputWidth, UINT OutputHeight, DXGI_FORMAT OutputFormat,
    UINT RefreshRateNumerator, UINT RefreshRateDenominator,
    UINT SyncInterval, UINT BufferUsage)
{
    loadReal();
    if (!g_realCreateDeviceInfo) return E_FAIL;
    return g_realCreateDeviceInfo(pAdapter,DriverType,SoftwareDevice,Flags,
        pLevel,LevelCount,SDKVersion,CreateDeviceFlags,SwapChainFlags,
        BufferCount,BufferWidth,BufferHeight,BufferFormat,SampleCount,Quality,
        OutputWidth,OutputHeight,OutputFormat,RefreshRateNumerator,RefreshRateDenominator,
        SyncInterval,BufferUsage);
}

HRESULT WINAPI D3D11Is11On12Supported(UINT* pSupported)
{
    loadReal();
    if (!g_realIs11On12) return E_FAIL;
    return g_realIs11On12(pSupported);
}

HRESULT WINAPI D3D11EnableStandardMultisampleQualityLevels(UINT QualityLevels)
{
    loadReal();
    if (!g_realEnableMSQL) return E_FAIL;
    return g_realEnableMSQL(QualityLevels);
}

HRESULT WINAPI D3D11GetMultisampleQualityLevels(UINT SampleCount, UINT* pNumQualityLevels)
{
    loadReal();
    if (!g_realGetMSQL) return E_FAIL;
    return g_realGetMSQL(SampleCount, pNumQualityLevels);
}

} // extern "C"
