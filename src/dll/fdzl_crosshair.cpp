// fdzl_crosshair.cpp — FDZL Injected Crosshair DLL (Hudsight-style)
// Build: x86_64-w64-mingw32-g++ -shared -static -O2 -std=gnu++17
//
// Injected into DayZ_x64.exe via fdzl_inject.exe (CreateRemoteThread + LoadLibraryA).
// NOT a proxy: the game loads its own d3d11.dll / dxgi.dll from system.
// This DLL hooks D3D11CreateDevice, D3D11CreateDeviceAndSwapChain, and
// CreateDXGIFactory1 via inline (MinHook-style) patches, then hooks
// IDXGISwapChain::Present (vtable index 11) to draw the crosshair.
//
// Live config: polls fdzl_crosshair.json (next to this DLL) mtime every 500 ms.

#include <windows.h>
#include <dxgi.h>
#include <dxgi1_2.h>
#include <d3d11.h>
#include <d3dcompiler.h>
#include <stdio.h>
#include <string.h>
#include <cstdint>

// ── Globals ────────────────────────────────────────────────────────────────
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
    int shape;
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

// ── Config state ───────────────────────────────────────────────────────────
static char g_configPath[MAX_PATH] = {};
static FILETIME g_lastMtime = {};
static bool g_mtimeInit = false;
static HANDLE g_configThread = nullptr;
static volatile bool g_threadRunning = false;
static volatile LONG g_lazyInit = 0;

// ── Real DLL handles ───────────────────────────────────────────────────────
static HMODULE g_realD3D11 = nullptr;
static HMODULE g_realDXGI = nullptr;

// ── Inline hooking (MinHook-style) ─────────────────────────────────────────
static constexpr size_t kHookSize = 32; // bytes copied into trampoline
static constexpr size_t kJmpSize = 5;   // E9 + 32-bit relative offset

struct InlineHook {
    BYTE* target;
    BYTE* hook;
    BYTE* trampoline; // [original kHookSize bytes][JMP back to target+kHookSize]
    BYTE savedBytes[kHookSize];
    bool active;
};

static InlineHook g_hookCreateDevice = {};
static InlineHook g_hookCreateDeviceSC = {};
static InlineHook g_hookCreateFactory1 = {};
static InlineHook g_hookCreateFactory2 = {};

static bool installHook(InlineHook& hk, BYTE* target, BYTE* hook) {
    if (hk.active) return true;
    hk.target = target;
    hk.hook = hook;
    memcpy(hk.savedBytes, target, kHookSize);

    // Allocate executable trampoline
    hk.trampoline = (BYTE*)VirtualAlloc(nullptr, kHookSize + kJmpSize, MEM_COMMIT | MEM_RESERVE, PAGE_EXECUTE_READWRITE);
    if (!hk.trampoline) return false;
    memcpy(hk.trampoline, target, kHookSize);
    // Append JMP back to target + kHookSize
    hk.trampoline[kHookSize] = 0xE9;
    *(int32_t*)(hk.trampoline + kHookSize + 1) = (int32_t)(target + kHookSize - (hk.trampoline + kHookSize + kJmpSize));

    // Patch target with JMP to hook
    DWORD oldProtect;
    if (!VirtualProtect(target, kJmpSize, PAGE_EXECUTE_READWRITE, &oldProtect)) return false;
    target[0] = 0xE9;
    *(int32_t*)(target + 1) = (int32_t)(hook - (target + kJmpSize));
    VirtualProtect(target, kJmpSize, oldProtect, &oldProtect);
    hk.active = true;
    return true;
}

static void removeHook(InlineHook& hk) {
    if (!hk.active) return;
    DWORD oldProtect;
    VirtualProtect(hk.target, kHookSize, PAGE_EXECUTE_READWRITE, &oldProtect);
    memcpy(hk.target, hk.savedBytes, kHookSize);
    VirtualProtect(hk.target, kHookSize, oldProtect, &oldProtect);
    VirtualFree(hk.trampoline, 0, MEM_RELEASE);
    hk.trampoline = nullptr;
    hk.active = false;
}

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
    if ((v = key("shape")))         cfg->shape = atoi(v);
    if ((v = key("size")))          cfg->size = (float)atof(v);
    if ((v = key("gap")))           cfg->gap = (float)atof(v);
    if ((v = key("thickness")))     cfg->thickness = (float)atof(v);
    if ((v = key("stretch")))       cfg->stretch = (float)atof(v);
    if ((v = key("chevronHeight"))) cfg->chevronHeight = (float)atof(v);
    if ((v = key("r")))             cfg->r = (float)atof(v);
    if ((v = key("g")))             cfg->g = (float)atof(v);
    if ((v = key("b")))             cfg->b = (float)atof(v);
    if ((v = key("opacity")))       cfg->opacity = (float)atof(v);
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
        if (high < 0 || low < 0) { cfg->enabled = false; return; }
        pixel = (BYTE)(high * 16 + low);
    }
}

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

static DWORD WINAPI configThread(LPVOID) {
    while (g_threadRunning) {
        Sleep(500);
        checkConfigMtime();
    }
    return 0;
}

// ── HLSL shader ────────────────────────────────────────────────────────────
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

    if (p2.x < 0.5) {
        bool h = (ax>=p0.y)&&(ax<lx)&&(ay<th);
        bool v = (ay>=p0.y)&&(ay<ly)&&(ax<th);
        if (h||v) a = p1.a;
        if (p2.y>0.5 && !h && !v) {
            float ot = th+1.0;
            bool ho=(ax>=p0.y-1.0)&&(ax<lx+1.0)&&(ay<ot)&&(ay>=th);
            bool vo=(ay>=p0.y-1.0)&&(ay<ly+1.0)&&(ax<ot)&&(ax>=th);
            if (ho||vo){ a=p1.a*0.5; col=borderColor; }
        }
    } else if (p2.x < 1.5) {
        float rd = p0.x*0.5, dist = length(d);
        if (dist<=rd) a = p1.a;
        if (p2.y>0.5 && dist>rd && dist<=rd+1.5){ a=p1.a*0.5; col=borderColor; }
    } else if (p2.x < 2.5) {
        float rd = p0.x, dist = length(d);
        float inr = rd-th, outr = rd+th;
        if (dist>=inr && dist<=outr) a = p1.a;
        if (p2.y>0.5 && a == 0.0 && dist>=inr-1.5 && dist<=outr+1.5){ a=p1.a*0.5; col=borderColor; }
    } else {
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

// ── Graphics pipeline init ─────────────────────────────────────────────────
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

// ── Draw crosshair ─────────────────────────────────────────────────────────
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

// ── Present hook (vtable index 11) ─────────────────────────────────────────
typedef HRESULT (STDMETHODCALLTYPE *fnPresent)(IDXGISwapChain*,UINT,UINT);
static fnPresent g_origPresent = nullptr;
static volatile LONG g_presentHooked = 0;

static HRESULT STDMETHODCALLTYPE hookPresent(IDXGISwapChain* sc, UINT si, UINT fl) {
    if (sc) {
        if (!g_device) {
            void* dev = nullptr;
            if (SUCCEEDED(sc->GetDevice(__uuidof(ID3D11Device), &dev)) && dev) {
                g_device = (ID3D11Device*)dev;
                g_device->GetImmediateContext(&g_context);
                initGraphics(g_device);
            }
        }
        DXGI_SWAP_CHAIN_DESC desc;
        if (SUCCEEDED(sc->GetDesc(&desc))) {
            g_width = desc.BufferDesc.Width;
            g_height = desc.BufferDesc.Height;
        }
    }
    drawCrosshair(g_context);
    return g_origPresent(sc, si, fl);
}

static void hookSwapChain(void* sc) {
    if (!sc) return;
    if (InterlockedCompareExchange(&g_presentHooked, 1, 0) != 0) return;
    void** vt = *(void***)sc;
    g_origPresent = (fnPresent)vt[11];
    vt[11] = (void*)hookPresent;
}

// ── D3D11 function hooks ───────────────────────────────────────────────────
typedef HRESULT (WINAPI *fnCreateDevice)(
    IDXGIAdapter*, D3D_DRIVER_TYPE, HMODULE, UINT,
    const D3D_FEATURE_LEVEL*, UINT, UINT,
    ID3D11Device**, D3D_FEATURE_LEVEL*, ID3D11DeviceContext**);
typedef HRESULT (WINAPI *fnCreateDeviceAndSwapChain)(
    IDXGIAdapter*, D3D_DRIVER_TYPE, HMODULE, UINT,
    const D3D_FEATURE_LEVEL*, UINT, UINT,
    const DXGI_SWAP_CHAIN_DESC*, IDXGISwapChain**,
    ID3D11Device**, D3D_FEATURE_LEVEL*, ID3D11DeviceContext**);

static fnCreateDevice g_realCreateDevice = nullptr;
static fnCreateDeviceAndSwapChain g_realCreateDeviceAndSwapChain = nullptr;

static HRESULT WINAPI hookD3D11CreateDevice(
    IDXGIAdapter* adapter, D3D_DRIVER_TYPE driverType, HMODULE software, UINT flags,
    const D3D_FEATURE_LEVEL* featureLevels, UINT featureLevelCount, UINT sdkVersion,
    ID3D11Device** device, D3D_FEATURE_LEVEL* featureLevel, ID3D11DeviceContext** context) {
    HRESULT hr = g_realCreateDevice(adapter, driverType, software, flags,
        featureLevels, featureLevelCount, sdkVersion, device, featureLevel, context);
    if (SUCCEEDED(hr) && device && *device) {
        if (!g_device) {
            g_device = *device;
            g_device->GetImmediateContext(&g_context);
            initGraphics(g_device);
        }
    }
    return hr;
}

static HRESULT WINAPI hookD3D11CreateDeviceAndSwapChain(
    IDXGIAdapter* adapter, D3D_DRIVER_TYPE driverType, HMODULE software, UINT flags,
    const D3D_FEATURE_LEVEL* featureLevels, UINT featureLevelCount, UINT sdkVersion,
    const DXGI_SWAP_CHAIN_DESC* swapChainDesc, IDXGISwapChain** createdSwapChain,
    ID3D11Device** device, D3D_FEATURE_LEVEL* featureLevel, ID3D11DeviceContext** context) {
    HRESULT hr = g_realCreateDeviceAndSwapChain(adapter, driverType, software, flags,
        featureLevels, featureLevelCount, sdkVersion,
        swapChainDesc, createdSwapChain,
        device, featureLevel, context);
    if (SUCCEEDED(hr)) {
        if (device && *device && !g_device) {
            g_device = *device;
            g_device->GetImmediateContext(&g_context);
            initGraphics(g_device);
        }
        if (createdSwapChain && *createdSwapChain) {
            hookSwapChain(*createdSwapChain);
        }
    }
    return hr;
}

// ── DXGI factory hooks ─────────────────────────────────────────────────────
typedef HRESULT (WINAPI *fnCreateFactory1)(REFIID, void**);
typedef HRESULT (WINAPI *fnCreateFactory2)(UINT, REFIID, void**);

static fnCreateFactory1 g_realCreateFactory1 = nullptr;
static fnCreateFactory2 g_realCreateFactory2 = nullptr;

// Factory vtable:
//   9  CreateSwapChain   13 CreateSwapChain1  14 CreateSwapChain2
typedef HRESULT (STDMETHODCALLTYPE *fnCreateSC)(void*, void*, void*, void**);
typedef HRESULT (STDMETHODCALLTYPE *fnCreateSC1)(void*, void*, void*, void*, UINT, void**);
typedef HRESULT (STDMETHODCALLTYPE *fnCreateSC2)(void*, void*, void*, void*, UINT, void**);

static fnCreateSC  g_origCreateSC = nullptr;
static fnCreateSC1 g_origCreateSC1 = nullptr;
static fnCreateSC2 g_origCreateSC2 = nullptr;

static HRESULT STDMETHODCALLTYPE hookCreateSC(void* factory, void* pDevice, void* pDesc, void** ppSC) {
    HRESULT hr = g_origCreateSC(factory, pDevice, pDesc, ppSC);
    if (SUCCEEDED(hr) && ppSC && *ppSC) hookSwapChain(*ppSC);
    return hr;
}
static HRESULT STDMETHODCALLTYPE hookCreateSC1(void* factory, void* pDevice, void* pDesc, void* pSample, UINT flags, void** ppSC) {
    HRESULT hr = g_origCreateSC1(factory, pDevice, pDesc, pSample, flags, ppSC);
    if (SUCCEEDED(hr) && ppSC && *ppSC) hookSwapChain(*ppSC);
    return hr;
}
static HRESULT STDMETHODCALLTYPE hookCreateSC2(void* factory, void* pDevice, void* pDesc, void* pSample, UINT flags, void** ppSC) {
    HRESULT hr = g_origCreateSC2(factory, pDevice, pDesc, pSample, flags, ppSC);
    if (SUCCEEDED(hr) && ppSC && *ppSC) hookSwapChain(*ppSC);
    return hr;
}

static void hookFactoryVtable(void* factory) {
    if (!factory) return;
    void** vt = *(void***)factory;
    if (!g_origCreateSC) { g_origCreateSC = (fnCreateSC)vt[9]; vt[9] = (void*)hookCreateSC; }
    if (!g_origCreateSC1) { g_origCreateSC1 = (fnCreateSC1)vt[13]; vt[13] = (void*)hookCreateSC1; }
    if (!g_origCreateSC2) { g_origCreateSC2 = (fnCreateSC2)vt[14]; vt[14] = (void*)hookCreateSC2; }
}

static HRESULT WINAPI hookCreateDXGIFactory1(REFIID riid, void** ppFactory) {
    HRESULT hr = g_realCreateFactory1(riid, ppFactory);
    if (SUCCEEDED(hr) && ppFactory && *ppFactory) hookFactoryVtable(*ppFactory);
    return hr;
}

static HRESULT WINAPI hookCreateDXGIFactory2(UINT flags, REFIID riid, void** ppFactory) {
    HRESULT hr = g_realCreateFactory2(flags, riid, ppFactory);
    if (SUCCEEDED(hr) && ppFactory && *ppFactory) hookFactoryVtable(*ppFactory);
    return hr;
}

// ── Load real DLLs + install hooks ─────────────────────────────────────────
static void loadRealDLLs() {
    // Load real d3d11.dll from System32
    g_realD3D11 = LoadLibraryExA("d3d11.dll", NULL, 0x00000800);
    if (!g_realD3D11) {
        char sys[MAX_PATH]; GetSystemDirectoryA(sys, MAX_PATH);
        char full[MAX_PATH]; snprintf(full, MAX_PATH, "%s\\d3d11.dll", sys);
        g_realD3D11 = LoadLibraryA(full);
    }
    if (g_realD3D11) {
        g_realCreateDevice = (fnCreateDevice)GetProcAddress(g_realD3D11, "D3D11CreateDevice");
        g_realCreateDeviceAndSwapChain = (fnCreateDeviceAndSwapChain)GetProcAddress(g_realD3D11, "D3D11CreateDeviceAndSwapChain");
    }
    // Load real dxgi.dll from System32
    g_realDXGI = LoadLibraryExA("dxgi.dll", NULL, 0x00000800);
    if (!g_realDXGI) {
        char sys[MAX_PATH]; GetSystemDirectoryA(sys, MAX_PATH);
        char full[MAX_PATH]; snprintf(full, MAX_PATH, "%s\\dxgi.dll", sys);
        g_realDXGI = LoadLibraryA(full);
    }
    if (g_realDXGI) {
        g_realCreateFactory1 = (fnCreateFactory1)GetProcAddress(g_realDXGI, "CreateDXGIFactory1");
        g_realCreateFactory2 = (fnCreateFactory2)GetProcAddress(g_realDXGI, "CreateDXGIFactory2");
    }
}

static void installAllHooks() {
    if (g_realCreateDevice && !g_hookCreateDevice.active)
        installHook(g_hookCreateDevice, (BYTE*)g_realCreateDevice, (BYTE*)hookD3D11CreateDevice);
    if (g_realCreateDeviceAndSwapChain && !g_hookCreateDeviceSC.active)
        installHook(g_hookCreateDeviceSC, (BYTE*)g_realCreateDeviceAndSwapChain, (BYTE*)hookD3D11CreateDeviceAndSwapChain);
    if (g_realCreateFactory1 && !g_hookCreateFactory1.active)
        installHook(g_hookCreateFactory1, (BYTE*)g_realCreateFactory1, (BYTE*)hookCreateDXGIFactory1);
    if (g_realCreateFactory2 && !g_hookCreateFactory2.active)
        installHook(g_hookCreateFactory2, (BYTE*)g_realCreateFactory2, (BYTE*)hookCreateDXGIFactory2);
}

// ── Init thread ────────────────────────────────────────────────────────────
static DWORD WINAPI initThread(LPVOID) {
    // Small delay to let the game's loader settle
    Sleep(100);

    loadConfig(g_configPath);
    g_threadRunning = true;
    g_configThread = CreateThread(nullptr, 0, configThread, nullptr, 0, nullptr);

    loadRealDLLs();
    installAllHooks();

    // Poll for device/swapchain: the game may have created them before we injected.
    // Our hooks catch future creations. For existing, we wait up to 15 s.
    // (In practice, injecting early — as soon as DayZ_x64.exe appears — means
    //  the game creates its device AFTER our hooks are in place.)
    for (int i = 0; i < 30; i++) {
        if (g_device && g_ready && g_presentHooked) break;
        Sleep(500);
    }

    // If still no Present hook after 15 s, the game likely created its
    // swapchain before injection. As a fallback, create our own factory
    // and device to at least get the graphics pipeline ready; the Present
    // hook will fire on the next swapchain recreation (resolution change, etc.).
    if (!g_device && g_realCreateDevice) {
        D3D_FEATURE_LEVEL level;
        ID3D11Device* dev = nullptr;
        ID3D11DeviceContext* ctx = nullptr;
        if (SUCCEEDED(g_realCreateDevice(nullptr, D3D_DRIVER_TYPE_HARDWARE, nullptr, 0,
                nullptr, 0, D3D11_SDK_VERSION, &dev, &level, &ctx))) {
            if (!g_device) { g_device = dev; g_context = ctx; initGraphics(dev); }
            else { dev->Release(); ctx->Release(); }
        }
    }

    return 0;
}

// ── DllMain (minimal) ──────────────────────────────────────────────────────
BOOL WINAPI DllMain(HINSTANCE h, DWORD reason, LPVOID) {
    if (reason == DLL_PROCESS_ATTACH) {
        DisableThreadLibraryCalls(h);
        char path[MAX_PATH];
        GetModuleFileNameA(h, path, MAX_PATH);
        char* s = strrchr(path, '\\');
        if (s) { *s = 0; strcat_s(path, MAX_PATH, "\\fdzl_crosshair.json"); }
        strncpy_s(g_configPath, MAX_PATH, path, _TRUNCATE);
        // Spawn init thread (NOT in DllMain directly — avoid loader lock issues)
        CreateThread(nullptr, 0, initThread, nullptr, 0, nullptr);
    }
    if (reason == DLL_PROCESS_DETACH) {
        g_threadRunning = false;
        if (g_configThread) {
            WaitForSingleObject(g_configThread, 2000);
            CloseHandle(g_configThread);
            g_configThread = nullptr;
        }
        // Remove inline hooks
        removeHook(g_hookCreateDevice);
        removeHook(g_hookCreateDeviceSC);
        removeHook(g_hookCreateFactory1);
        removeHook(g_hookCreateFactory2);
        // Release graphics resources
        if (g_pixelView) g_pixelView->Release();
        if (g_pixels) g_pixels->Release();
        if (g_blend) g_blend->Release();
        if (g_rs) g_rs->Release();
        if (g_cb) g_cb->Release();
        if (g_ps) g_ps->Release();
        if (g_vs) g_vs->Release();
        g_ready = false;
    }
    return TRUE;
}

// ── Exports (minimal: injected DLL doesn't need proxy exports) ─────────────
extern "C" {
    // Version marker (useful for debugging)
    DWORD WINAPI FDZLGetVersion() { return 2; }
}
