// Launcher-owned, click-through layered window. All calls run on the FDZL UI thread.
#define WIN32_LEAN_AND_MEAN
#include <windows.h>
#include <cstring>

struct Surface {
HWND panel;
HDC dc;
HBITMAP buffer;
HGDIOBJ original;
void* pixels;
SIZE size;

void CloseFeed() {
    if (panel) DestroyWindow(panel);
    panel = nullptr;
    if (dc && original) SelectObject(dc, original);
    if (buffer) DeleteObject(buffer);
    if (dc) DeleteDC(dc);
    dc = nullptr;
    original = buffer = nullptr;
    pixels = nullptr;
    size = {};
}

bool allocate(int width, int height) {
    CloseFeed();
    panel = CreateWindowExW(WS_EX_LAYERED | WS_EX_TRANSPARENT | WS_EX_TOOLWINDOW | WS_EX_NOACTIVATE,
        L"STATIC", L"FDZL Killfeed", WS_POPUP, 0, 0, width, height, nullptr, nullptr, GetModuleHandleW(nullptr), nullptr);
    if (!panel) return false;
    dc = CreateCompatibleDC(nullptr);
    if (!dc) return false;
    BITMAPINFO info = {};
    auto& h = info.bmiHeader;
    h.biSize = sizeof(h);
    h.biWidth = width;
    h.biHeight = -height;
    h.biPlanes = 1;
    h.biBitCount = 32;
    h.biCompression = BI_RGB;
    buffer = CreateDIBSection(dc, &info, DIB_RGB_COLORS, &pixels, nullptr, 0);
    if (!buffer || !pixels) return false;
    original = SelectObject(dc, buffer);
    size = {width, height};
    return original != nullptr;
}

int PaintFeed(const void* bgra, int bytes, int x, int y, int width, int height) {
    if (!bgra || width < 1 || height < 1 || width > 16384 || height > 16384 ||
        bytes != width * height * 4) return 0;
    if ((!IsWindow(panel) || size.cx != width || size.cy != height) && !allocate(width, height)) {
        CloseFeed();
        return 0;
    }
    GdiFlush();
    memcpy(pixels, bgra, bytes);
    POINT position = {x, y}, source = {};
    BLENDFUNCTION blend = {AC_SRC_OVER, 0, 255, AC_SRC_ALPHA};
    if (!UpdateLayeredWindow(panel, nullptr, &position, &size, dc, &source, 0, &blend, ULW_ALPHA)) return 0;
    return SetWindowPos(panel, HWND_TOPMOST, 0, 0, 0, 0,
        SWP_NOMOVE | SWP_NOSIZE | SWP_NOACTIVATE | SWP_SHOWWINDOW | SWP_NOOWNERZORDER);
}
};

static Surface surfaces[2] = {};
extern "C" __declspec(dllexport) void CloseFeed(unsigned index) {
    if (index < 2) surfaces[index].CloseFeed();
}
extern "C" __declspec(dllexport) int PaintFeed(unsigned index, const void* bgra, int bytes, int x, int y, int width, int height) {
    return index < 2 && surfaces[index].PaintFeed(bgra, bytes, x, y, width, height);
}
