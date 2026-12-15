param([string] $CertificateThumbprint)

$ErrorActionPreference = 'Stop'
$vswhere = Join-Path ${env:ProgramFiles(x86)} 'Microsoft Visual Studio\Installer\vswhere.exe'
$msbuild = if (Test-Path $vswhere) {
    & $vswhere -latest -products '*' -requires Microsoft.Component.MSBuild -find 'MSBuild\**\Bin\MSBuild.exe' |
        Select-Object -First 1
}
if (!$msbuild) { throw 'Install Visual Studio with Universal Windows Platform development and Windows SDK 10.0.26100.0.' }

Add-Type -AssemblyName System.Drawing
$logo = [Drawing.Image]::FromFile((Join-Path $PSScriptRoot '..\src\fdzl.png'))
try {
    $files = @{
        'Assets\Logo44.png' = @(44, 44)
        'Assets\Logo50.png' = @(50, 50)
        'Assets\Logo150.png' = @(150, 150)
        'Assets\Splash.png' = @(620, 300)
    }
    foreach ($size in 16, 20, 24, 32, 44, 256) {
        $files["GameBar\Icons\icon.targetsize-$size.png"] = @($size, $size)
    }
    foreach ($name in $files.Keys) {
        $target = Join-Path $PSScriptRoot $name
        [void][IO.Directory]::CreateDirectory((Split-Path $target))
        $width, $height = $files[$name]
        $iconSize = [Math]::Min($width, $height)
        $bitmap = [Drawing.Bitmap]::new($width, $height)
        $graphics = [Drawing.Graphics]::FromImage($bitmap)
        try {
            $graphics.InterpolationMode = [Drawing.Drawing2D.InterpolationMode]::HighQualityBicubic
            $graphics.DrawImage($logo, [int](($width - $iconSize) / 2), 0, $iconSize, $iconSize)
            $bitmap.Save($target, [Drawing.Imaging.ImageFormat]::Png)
        } finally {
            $graphics.Dispose()
            $bitmap.Dispose()
        }
    }
} finally {
    $logo.Dispose()
}

$buildArgs = @('/restore', '/verbosity:minimal', '/p:Configuration=Release', '/p:Platform=x64', '/p:UapAppxPackageBuildMode=SideloadOnly',
    '/p:GenerateAppxPackageOnBuild=true', '/p:GenerateTestArtifacts=true', '/p:AppxLogTelemetryFromSideloadingScript=false')
if ($CertificateThumbprint) {
    if ($CertificateThumbprint -notmatch '^[A-Fa-f0-9]{40}$') { throw 'Invalid certificate thumbprint.' }
    $buildArgs += '/p:AppxPackageSigningEnabled=true', "/p:PackageCertificateThumbprint=$CertificateThumbprint"
}
& $msbuild (Join-Path $PSScriptRoot 'FDZL.GameBar.csproj') @buildArgs
exit $LASTEXITCODE
