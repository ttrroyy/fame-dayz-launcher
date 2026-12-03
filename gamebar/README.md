# FDZL Crosshair for Xbox Game Bar

Game Bar hosts a UWP widget registered with Windows. FDZL writes the same SVG used by its desktop overlay and preview into the widget's local data. The widget shows the pinned crosshair while DayZ is active; a short lease makes it disappear if FDZL closes. No Game Bar package is needed to use the other crosshair modes.

## Build and install for testing

1. Install Visual Studio 2022 with Universal Windows Platform development, the UWP managed build tools and Windows SDK `10.0.26100.0`.
2. Run `powershell -NoProfile -File gamebar/build.ps1` to generate the logos and build. For an installable sideload package, pass `-CertificateThumbprint` with the thumbprint of a trusted code-signing certificate whose subject is `CN=Fame DayZ Launcher`. Otherwise use Visual Studio to deploy it in Developer Mode. Output packages are under `gamebar/AppPackages`.
3. Install or update Xbox Game Bar from Microsoft Store. Install the signed widget and its platform dependencies using the generated package's install script, or deploy it from Visual Studio. Use the same Windows account for FDZL and Game Bar.
4. In FDZL, enable the crosshair, choose **Xbox Game Bar** and save. In DayZ press **Win+G**, open **FDZL Crosshair** from the Widget Menu, center and pin it, and enable Game Bar click-through. Windows Settings → Apps can remove the widget independently of FDZL.

Game Bar must be able to appear over the game. If Win+G does not work in a given exclusive fullscreen session, use borderless mode. The launcher checks package installation; pinning and click-through are controlled in Game Bar.
