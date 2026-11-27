// fdzl_crosshair.cpp — FDZL D3D11 Proxy DLL (crosshair overlay)
// Build: clang -shared -o fdzl_crosshair.dll fdzl_crosshair.cpp -I<include> -L<lib> -ld3d11 -ldxgi -ld3dcompiler -O2
//
// Loaded by the game as d3d11.dll. Forwards D3D11CreateDevice /
// D3D11CreateDeviceAndSwapChain to the real system d3d11.dll, hooks
// IDXGISwapChain::Present (vtable index 9) and draws the crosshair on top.
//
// In-game controls:
//   Toggle hotkey (default F9)  — enable / disable the crosshair
//   Cycle hotkey (default F10)  — cycle through presets from the JSON config
//   JSON mtime poll (500 ms)    — re-read config when the launcher writes a new design

#include <windows.h>
#include <d3d11.h>
#include <dxgi.h>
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
static bool g_ready = false;
static bool g_enabled = true;
static UINT g_width = 1920, g_height = 1080;

struct CrosshairConfig {
    int shape;      // 0=cross 1=dot 2=circle
    int size, gap, thickness, stretch;
    float r, g, b, opacity;
    bool outline;
};
static CrosshairConfig g_cfg = { 0, 10, 4, 2, 100, 0.96f, 0.96f, 0.96f, 1.0f, true };

// ── In-game control state ──────────────────────────────────────────────────
static char g_configPath[MAX_PATH] = {};
static FILETIME g_lastMtime = {};
static bool g_mtimeInit = false;
static DWORD g_hotkey = 120;        // F9
static DWORD g_cycleHotkey = 121;   // F10
static int g_presetIndex = 0;
#define MAX_PRESETS 16
static CrosshairConfig g_presets[MAX_PRESETS];
static int g_presetCount = 0;
static HANDLE g_configThread = nullptr;
static volatile bool g_threadRunning = false;

// ── Config field parser ────────────────────────────────────────────────────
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
    if ((v = key("size")))      cfg->size = atoi(v);
    if ((v = key("gap")))       cfg->gap = atoi(v);
    if ((v = key("thickness"))) cfg->thickness = atoi(v);
    if ((v = key("stretch")))   cfg->stretch = atoi(v);
    if ((v = key("r")))         cfg->r = (float)atof(v);
    if ((v = key("g")))         cfg->g = (float)atof(v);
    if ((v = key("b")))         cfg->b = (float)atof(v);
    if ((v = key("opacity")))   cfg->opacity = (float)atof(v);
    if (strstr(buf, "\"outline\": false")) cfg->outline = false;
    if (strstr(buf, "\"outline\": true"))  cfg->outline = true;
}

// ── Hotkey management ──────────────────────────────────────────────────────
static void applyHotkeys() {
    UnregisterHotKey(nullptr, 1);
    UnregisterHotKey(nullptr, 2);
    if (g_hotkey) RegisterHotKey(nullptr, 1, 0, g_hotkey);
    if (g_cycleHotkey) RegisterHotKey(nullptr, 2, 0, g_cycleHotkey);
}

// ── Preset cycling ─────────────────────────────────────────────────────────
static void cyclePreset() {
    if (g_presetCount <= 1) return;
    g_presetIndex = (g_presetIndex + 1) % g_presetCount;
    g_cfg = g_presets[g_presetIndex];
}

// ── Full config loader ─────────────────────────────────────────────────────
static void loadConfigFull(const char* path, bool registerHotkeys = true) {
    FILE* f = fopen(path, "r");
    if (!f) return;
    fseek(f, 0, SEEK_END);
    long len = ftell(f);
    fseek(f, 0, SEEK_SET);
    if (len <= 0 || len > 65536) { fclose(f); return; }
    char* buf = (char*)malloc(len + 1);
    if (!buf) { fclose(f); return; }
    fread(buf, 1, len, f);
    buf[len] = 0;
    fclose(f);

    // Parse top-level fields (null-terminate at "presets" to avoid matching preset fields)
    char* presetsPos = strstr(buf, "\"presets\"");
    char savedChar = 0;
    if (presetsPos) { savedChar = *presetsPos; *presetsPos = 0; }
    parseFields(buf, &g_cfg);
    if (presetsPos) *presetsPos = savedChar;

    // Parse enabled
    if (strstr(buf, "\"enabled\": true"))  g_enabled = true;
    if (strstr(buf, "\"enabled\": false")) g_enabled = false;

    // Parse hotkeys and preset index
    auto key = [&](const char* k) -> const char* {
        char pat[64]; snprintf(pat, sizeof(pat), "\"%s\"", k);
        char* p = strstr(buf, pat);
        if (!p) return nullptr;
        p = strchr(p + strlen(pat), ':');
        return p ? p + 1 : nullptr;
    };
    const char* v;
    if ((v = key("hotkey"))) {
        int hk = atoi(v);
        if (hk >= 8 && hk <= 254) g_hotkey = (DWORD)hk;
    }
    if ((v = key("cycleHotkey"))) {
        int hk = atoi(v);
        if (hk >= 8 && hk <= 254) g_cycleHotkey = (DWORD)hk;
    }
    if ((v = key("presetIndex"))) g_presetIndex = atoi(v);

    // Parse presets array
    g_presetCount = 0;
    if (presetsPos) {
        char* bracket = strchr(presetsPos, '[');
        if (bracket) {
            char* p = bracket + 1;
            while (g_presetCount < MAX_PRESETS) {
                p = strchr(p, '{');
                if (!p) break;
                char* end = strchr(p, '}');
                if (!end) break;
                int blockLen = (int)(end - p + 1);
                char block[512];
                if (blockLen < (int)sizeof(block)) {
                    memcpy(block, p, blockLen);
                    block[blockLen] = 0;
                    CrosshairConfig preset = g_cfg;
                    parseFields(block, &preset);
                    g_presets[g_presetCount++] = preset;
                }
                p = end + 1;
                while (*p == ',' || *p == ' ' || *p == '\n' || *p == '\r' || *p == '\t') p++;
                if (*p == ']' || *p != '{') break;
            }
        }
    }
    if (g_presetIndex >= g_presetCount) g_presetIndex = 0;

    free(buf);
    if (registerHotkeys) applyHotkeys();
}

// ── Mtime check ────────────────────────────────────────────────────────────
static void checkConfigMtime() {
    WIN32_FILE_ATTRIBUTE_DATA attrs;
    if (!GetFileAttributesExA(g_configPath, GetFileExInfoStandard, &attrs)) return;
    if (!g_mtimeInit) {
        g_lastMtime = attrs.ftLastWriteTime;
        g_mtimeInit = true;
        return;
    }
    if (memcmp(&attrs.ftLastWriteTime, &g_lastMtime, sizeof(FILETIME)) == 0) return;
    g_lastMtime = attrs.ftLastWriteTime;
    loadConfigFull(g_configPath);
}

// ── Config thread (hotkeys + mtime polling) ────────────────────────────────
static DWORD WINAPI configThread(LPVOID) {
    applyHotkeys();
    MSG msg;
    while (g_threadRunning) {
        DWORD result = MsgWaitForMultipleObjects(0, nullptr, FALSE, 500, QS_ALLINPUT);
        while (PeekMessage(&msg, nullptr, 0, 0, PM_REMOVE)) {
            if (msg.message == WM_HOTKEY) {
                if (msg.wParam == 1) g_enabled = !g_enabled;
                else if (msg.wParam == 2) cyclePreset();
            }
        }
        checkConfigMtime();
    }
    UnregisterHotKey(nullptr, 1);
    UnregisterHotKey(nullptr, 2);
    return 0;
}

// ── HLSL shader (full-screen triangle, pixel-space math) ──────────────────
static const char* kShader = R"SHADER(
cbuffer XhairCB : register(b0) {
    float4 p0; // size, gap, thickness, stretch/100
    float4 p1; // r, g, b, opacity
    float4 p2; // shape, outline, 0, 0
    float4 p3; // width, height, 0, 0
};
struct VSOut { float4 pos : SV_Position; float2 uv : TEXCOORD0; };

VSOut VS(uint id : SV_VertexID) {
    VSOut o;
    o.uv  = float2((id==2)?2.0:0.0, (id==1)?2.0:0.0);
    o.pos = float4(o.uv*float2(2.0,-2.0)+float2(-1.0,1.0), 0, 1);
    return o;
}

float4 PS(VSOut i) : SV_Target {
    float2 px = i.uv * p3.xy;
    float2 c  = p3.xy * 0.5;
    float2 d  = px - c;
    float ax  = abs(d.x), ay = abs(d.y);
    float th  = p0.z * 0.5;
    float lx  = p0.x * p0.w + p0.y;
    float ly  = p0.x + p0.y;
    float a   = 0.0;
    float3 col = p1.rgb;

    if (p2.x < 0.5) {                       // cross
        bool h = (ax>=p0.y)&&(ax<lx)&&(ay<th);
        bool v = (ay>=p0.y)&&(ay<ly)&&(ax<th);
        if (h||v) a = p1.a;
        if (p2.y>0.5 && !h && !v) {
            float ot = th+1.0;
            bool ho=(ax>=p0.y-1.0)&&(ax<lx+1.0)&&(ay<ot)&&(ay>=th);
            bool vo=(ay>=p0.y-1.0)&&(ay<ly+1.0)&&(ax<ot)&&(ax>=th);
            if (ho||vo){ a=p1.a*0.5; col=float3(0.03); }
        }
    } else if (p2.x < 1.5) {               // dot
        float rd = p0.x*0.5, dist = length(d);
        if (dist<=rd) a = p1.a;
        if (p2.y>0.5 && dist>rd && dist<=rd+1.5){ a=p1.a*0.5; col=float3(0.03); }
    } else {                                // circle
        float rd = p0.x, dist = length(d);
        float inr = rd-th, outr = rd+th;
        if (dist>=inr && dist<=outr) a = p1.a;
        if (p2.y>0.5 && dist>=inr-1.5 && dist<=outr+1.5){ a=p1.a*0.5; col=float3(0.03); }
    }
    return float4(col, a);
}
)SHADER";

// ── Init graphics pipeline ─────────────────────────────────────────────────
static void initGraphics(ID3D11Device* dev, ID3D11DeviceContext* ctx) {
    if (g_ready) return;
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
    g_ready = true;
}

// ── Draw crosshair (save/restore pipeline state) ───────────────────────────
static void drawCrosshair(ID3D11DeviceContext* ctx) {
    if (!g_ready || !g_enabled || !ctx) return;

    D3D11_MAPPED_SUBRESOURCE m;
    if (SUCCEEDED(ctx->Map(g_cb,0,D3D11_MAP_WRITE_DISCARD,0,&m))) {
        float* p=(float*)m.pData;
        p[0]=(float)g_cfg.size;  p[1]=(float)g_cfg.gap;
        p[2]=(float)g_cfg.thickness; p[3]=(float)g_cfg.stretch/100.0f;
        p[4]=g_cfg.r; p[5]=g_cfg.g; p[6]=g_cfg.b; p[7]=g_cfg.opacity;
        p[8]=(float)g_cfg.shape; p[9]=g_cfg.outline?1.0f:0.0f;
        p[10]=0; p[11]=0;
        p[12]=(float)g_width; p[13]=(float)g_height; p[14]=0; p[15]=0;
        ctx->Unmap(g_cb,0);
    }

    ID3D11RasterizerState* oRS=nullptr; ctx->RSGetState(&oRS);
    ID3D11PixelShader*    oPS=nullptr; ctx->PSGetShader(&oPS,nullptr,nullptr);
    ID3D11VertexShader*   oVS=nullptr; ctx->VSGetShader(&oVS,nullptr,nullptr);
    ID3D11InputLayout*    oIL=nullptr; ctx->IAGetInputLayout(&oIL);
    ID3D11Buffer* oVB=nullptr; UINT oStr=0,oOff=0;
    ctx->IAGetVertexBuffers(0,1,&oVB,&oStr,&oOff);

    ctx->IASetInputLayout(nullptr);
    ctx->IASetPrimitiveTopology(D3D11_PRIMITIVE_TOPOLOGY_TRIANGLELIST);
    ctx->VSSetShader(g_vs,nullptr,0);
    ctx->PSSetShader(g_ps,nullptr,0);
    ctx->RSSetState(g_rs);
    ID3D11Buffer* bufs[1]={g_cb};
    ctx->PSSetConstantBuffers(0,1,bufs);
    ctx->Draw(3,0);

    ctx->IASetInputLayout(oIL);
    ID3D11Buffer* vbs[1]={oVB};
    ctx->IASetVertexBuffers(0,1,vbs,&oStr,&oOff);
    ctx->VSSetShader(oVS,nullptr,0);
    ctx->PSSetShader(oPS,nullptr,0);
    ctx->RSSetState(oRS);
    if(oRS)oRS->Release(); if(oPS)oPS->Release();
    if(oVS)oVS->Release(); if(oIL)oIL->Release(); if(oVB)oVB->Release();
}

// ── Hook IDXGISwapChain::Present (vtable index 9) ──────────────────────────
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
    g_origPresent = (fnPresent)vt[9];
    vt[9] = (void*)hookPresent;
}

// ── Load real d3d11.dll by full system path ────────────────────────────────
typedef HRESULT (WINAPI *fnCreateDev)(IDXGIAdapter*,D3D_DRIVER_TYPE,HMODULE,UINT,
    const D3D_FEATURE_LEVEL*,UINT,UINT,ID3D11Device**,D3D_FEATURE_LEVEL*,ID3D11DeviceContext**);
typedef HRESULT (WINAPI *fnCreateDevSC)(IDXGIAdapter*,D3D_DRIVER_TYPE,HMODULE,UINT,
    const D3D_FEATURE_LEVEL*,UINT,UINT,const DXGI_SWAP_CHAIN_DESC*,
    IDXGISwapChain**,ID3D11Device**,D3D_FEATURE_LEVEL*,ID3D11DeviceContext**);
static fnCreateDev    g_realCreateDev = nullptr;
static fnCreateDevSC  g_realCreateDevSC = nullptr;

static void loadReal() {
    if (g_realD3D11) return;
    char sys[MAX_PATH]; GetSystemDirectoryA(sys, MAX_PATH);
    char full[MAX_PATH]; snprintf(full, MAX_PATH, "%s\\d3d11.dll", sys);
    g_realD3D11 = LoadLibraryA(full);
    if (!g_realD3D11) return;
    g_realCreateDev   = (fnCreateDev)  GetProcAddress(g_realD3D11, "D3D11CreateDevice");
    g_realCreateDevSC = (fnCreateDevSC)GetProcAddress(g_realD3D11, "D3D11CreateDeviceAndSwapChain");
}

// ── DllMain ────────────────────────────────────────────────────────────────
BOOL WINAPI DllMain(HINSTANCE h, DWORD reason, LPVOID) {
    if (reason == DLL_PROCESS_ATTACH) {
        DisableThreadLibraryCalls(h);
        loadReal();
        char path[MAX_PATH];
        GetModuleFileNameA(h, path, MAX_PATH);
        char* s = strrchr(path, '\\');
        if (s) { *s = 0; strcat_s(path, MAX_PATH, "\\fdzl_crosshair.json"); }
        strncpy_s(g_configPath, MAX_PATH, path, _TRUNCATE);
        loadConfigFull(g_configPath, false);
        g_threadRunning = true;
        g_configThread = CreateThread(nullptr, 0, configThread, nullptr, 0, nullptr);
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
    HRESULT hr = g_realCreateDev(pAdapter,DriverType,SoftwareDevice,Flags,
        pLevels,LevelCount,SDKVersion,ppDevice,pLevel,ppCtx);
    if (SUCCEEDED(hr) && ppDevice && *ppDevice) {
        g_device = *ppDevice;
        g_context = (ppCtx && *ppCtx) ? *ppCtx : nullptr;
        if (!g_context) g_device->GetImmediateContext(&g_context);
        initGraphics(g_device, g_context);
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
    HRESULT hr = g_realCreateDevSC(pAdapter,DriverType,SoftwareDevice,Flags,
        pLevels,LevelCount,SDKVersion,pSCDesc,ppSC,ppDevice,pLevel,ppCtx);
    if (SUCCEEDED(hr) && ppDevice && *ppDevice) {
        g_device = *ppDevice;
        g_context = (ppCtx && *ppCtx) ? *ppCtx : nullptr;
        if (!g_context) g_device->GetImmediateContext(&g_context);
        initGraphics(g_device, g_context);
        if (ppSC && *ppSC) hookSwapChain(*ppSC);
    }
    return hr;
}

} // extern "C"
