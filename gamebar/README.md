# FDZL widgets for Xbox Game Bar

Game Bar hosts a UWP widget registered with Windows. FDZL writes the same SVG used by its desktop overlay and preview into the widget's local data. The widget shows the pinned crosshair while DayZ is active; a short lease makes it disappear if FDZL closes. No Game Bar package is needed to use the other crosshair modes.

The package also provides **FDZL Killfeed**. It uses transparent frames rendered by the launcher's StreamKit view, so Discord text, emojis, avatars, card width and appearance match the window overlay. Game Bar controls the widget's placement and viewport size. Mouse-wheel scrolling is available while Win+G is open. The launcher retains the selected position when Game Bar closes.

## Build and install for testing

1. Install Visual Studio 2022 with Universal Windows Platform development, the UWP managed build tools and Windows SDK `10.0.26100.0`.
2. Run `powershell -NoProfile -File gamebar/build.ps1` to generate the logos and build. For an installable sideload package, pass `-CertificateThumbprint` with the thumbprint of a trusted code-signing certificate whose subject is `CN=Fame DayZ Launcher`. Otherwise use Visual Studio to deploy it in Developer Mode. Output packages are under `gamebar/AppPackages`.
3. Install or update Xbox Game Bar from Microsoft Store. Install the signed widget and its platform dependencies using the generated package's install script, or deploy it from Visual Studio. Use the same Windows account for FDZL and Game Bar.
4. In FDZL, enable the crosshair, choose **Xbox Game Bar** and save. In DayZ press **Win+G**, open **FDZL Crosshair** from the Widget Menu, center and pin it, and enable Game Bar click-through. Windows Settings → Apps can remove the widget independently of FDZL.

Game Bar must be able to appear over the game. If Win+G does not work in a given exclusive fullscreen session, use borderless mode. The launcher checks package installation; pinning and click-through are controlled in Game Bar.

For Killfeed, select **Xbox Game Bar** on the launcher's **Killfeed** tab, enable the feed and open **FDZL Killfeed** from the Win+G Widget Menu. Resize, move and pin the widget in Game Bar. Keep FDZL and the Discord desktop app running.

To include the signed widget installer in a portable launcher build, run `npm run package -- <output-directory> <signed-widget-directory>` from the repository root. Pass the complete extracted widget artifact, including `Add-AppDevPackage.ps1`, its language resources, the signed package, its certificate, and `Dependencies`. The launcher offers the same installation wizard from either overlay's Game Bar setup.

## Установка тестового виджета из GitHub Actions

1. Распакуйте артефакт `FDZL-Game-Bar-widget-preview-x64` целиком. Запустите `Add-AppDevPackage.ps1` через «Выполнить с помощью PowerShell». Если Windows запрашивает подтверждение, проверьте, что это тестовый сертификат `Fame DayZ Launcher` из того же архива.
2. Запустите FDZL, выберите **Xbox Game Bar**, включите прицел и сохраните настройки. Запустите DayZ под той же учётной записью Windows.
3. Нажмите **Win+G**, выберите **FDZL Crosshair** в меню виджетов. Перетащите виджет, чтобы прицел совпал с центром экрана, нажмите кнопку закрепления и включите сквозные клики в Xbox Game Bar. Статусы видны в настройке режима прицела FDZL.
4. Нажмите **Win+G** ещё раз: панель закроется, а закреплённый прицел останется, пока активна DayZ. Виджет можно удалить отдельно через «Параметры → Приложения → FDZL Crosshair».
5. Режим можно сменить в редакторе прицела FDZL без закрытия DayZ: выберите режим и нажмите «Сохранить». ReShade доступен при включённом фиксе. После смены режима на ReShade или обратно нажмите **Reload** в меню ReShade.

Тестовый пакет подписан короткоживущим сертификатом конкретной сборки; это не выпуск Microsoft Store. Если Game Bar не появляется по Win+G поверх игры, виджет тоже не сможет отрисоваться в этом режиме.
