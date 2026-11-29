// fdzl_inject.cpp — FDZL DLL Injector (Hudsight-style)
// Usage: fdzl_inject.exe <pid> <dll_path>
// Build: x86_64-w64-mingw32-g++ -O2 -std=gnu++17 -o fdzl_inject.exe fdzl_inject.cpp -lkernel32 -lpsapi

#include <windows.h>
#include <psapi.h>
#include <stdio.h>

int main(int argc, char* argv[]) {
    if (argc < 3) {
        fprintf(stderr, "Usage: %s <pid> <dll_path>\n", argv[0]);
        return 1;
    }

    DWORD pid = (DWORD)atoi(argv[1]);
    const char* dllPath = argv[2];

    // 1. Open target process
    HANDLE hProcess = OpenProcess(PROCESS_ALL_ACCESS, FALSE, pid);
    if (!hProcess) {
        fprintf(stderr, "[FDZL] OpenProcess(%lu) failed, GLE=%lu\n", (unsigned long)pid, GetLastError());
        return 2;
    }

    // 2. Allocate memory in target for DLL path string
    SIZE_T pathLen = strlen(dllPath) + 1;
    LPVOID remoteMem = VirtualAllocEx(hProcess, NULL, pathLen, MEM_COMMIT | MEM_RESERVE, PAGE_READWRITE);
    if (!remoteMem) {
        fprintf(stderr, "[FDZL] VirtualAllocEx failed, GLE=%lu\n", GetLastError());
        CloseHandle(hProcess);
        return 3;
    }

    // 3. Write DLL path into target memory
    if (!WriteProcessMemory(hProcess, remoteMem, dllPath, pathLen, NULL)) {
        fprintf(stderr, "[FDZL] WriteProcessMemory failed, GLE=%lu\n", GetLastError());
        VirtualFreeEx(hProcess, remoteMem, 0, MEM_RELEASE);
        CloseHandle(hProcess);
        return 4;
    }

    // 4. Create remote thread: LoadLibraryA(dllPath)
    HMODULE kernel32 = GetModuleHandleA("kernel32.dll");
    FARPROC loadLib = GetProcAddress(kernel32, "LoadLibraryA");
    if (!loadLib) {
        fprintf(stderr, "[FDZL] GetProcAddress(LoadLibraryA) failed\n");
        VirtualFreeEx(hProcess, remoteMem, 0, MEM_RELEASE);
        CloseHandle(hProcess);
        return 5;
    }

    HANDLE hThread = CreateRemoteThread(hProcess, NULL, 0,
        (LPTHREAD_START_ROUTINE)loadLib, remoteMem, 0, NULL);
    if (!hThread) {
        fprintf(stderr, "[FDZL] CreateRemoteThread failed, GLE=%lu\n", GetLastError());
        VirtualFreeEx(hProcess, remoteMem, 0, MEM_RELEASE);
        CloseHandle(hProcess);
        return 5;
    }

    // 5. Wait for LoadLibrary to finish (5s timeout)
    DWORD waitResult = WaitForSingleObject(hThread, 5000);
    DWORD exitCode = 0;
    if (waitResult == WAIT_TIMEOUT) {
        fprintf(stderr, "[FDZL] LoadLibraryA timed out (5s)\n");
    } else if (WAIT_OBJECT_0 == waitResult) {
        GetExitCodeThread(hThread, &exitCode);
        if (exitCode == 0) {
            fprintf(stderr, "[FDZL] LoadLibraryA returned NULL (DLL failed to load)\n");
        } else {
            printf("[FDZL] Injected %s into PID %lu (HMODULE=0x%lx)\n", dllPath, (unsigned long)pid, (unsigned long)exitCode);
        }
    }

    // 6. Give DllMain a moment to finish, then clean up
    Sleep(200);
    CloseHandle(hThread);
    VirtualFreeEx(hProcess, remoteMem, 0, MEM_RELEASE);
    CloseHandle(hProcess);

    if (waitResult == WAIT_TIMEOUT) return 6;
    if (exitCode == 0) return 7;
    return 0;
}
