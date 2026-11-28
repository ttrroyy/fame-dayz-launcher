$ErrorActionPreference = 'Stop'

$target = Split-Path -LiteralPath $env:FDZL_UPDATE_EXE
$work = Split-Path -LiteralPath $env:FDZL_UPDATE_FILE
$changes = [System.Collections.Generic.List[object]]::new()

try {
  $application = Get-Process -Id ([int]$env:FDZL_UPDATE_PID) -ErrorAction SilentlyContinue
  if ($application -and -not $application.WaitForExit(30000)) {
    throw 'FDZL did not close.'
  }

  if ($env:FDZL_UPDATE_INSTALLED) {
    $installer = Start-Process -FilePath $env:FDZL_UPDATE_FILE -ArgumentList '/S', '--updated' -PassThru -Wait
    if ($installer.ExitCode -ne 0) { throw "Installer exited with code $($installer.ExitCode)." }
  } else {
    $stage = Join-Path $work 'stage'
    Expand-Archive -LiteralPath $env:FDZL_UPDATE_FILE -DestinationPath $stage
    $roots = @(Get-ChildItem -LiteralPath $stage -Force)
    if ($roots.Count -ne 1 -or -not $roots[0].PSIsContainer) { throw 'Invalid FDZL archive.' }
    $source = $roots[0].FullName
    if (-not (Test-Path -LiteralPath (Join-Path $source 'FDZL.exe') -PathType Leaf) -or
        -not (Test-Path -LiteralPath (Join-Path $source 'resources/app.asar') -PathType Leaf) -or
        (Test-Path -LiteralPath (Join-Path $source 'resources/fdzl-installed'))) {
      throw 'Invalid FDZL Portable archive.'
    }

    $backupRoot = Join-Path $work 'backup'
    foreach ($file in Get-ChildItem -LiteralPath $source -File -Recurse -Force) {
      $relative = $file.FullName.Substring($source.Length + 1)
      $destination = Join-Path $target $relative
      $backup = $null
      if (Test-Path -LiteralPath $destination -PathType Leaf) {
        $backup = Join-Path $backupRoot $relative
        [IO.Directory]::CreateDirectory([IO.Path]::GetDirectoryName($backup)) | Out-Null
        Copy-Item -LiteralPath $destination -Destination $backup -Force
      } elseif (Test-Path -LiteralPath $destination) {
        throw "An existing directory blocks $relative."
      }
      [IO.Directory]::CreateDirectory([IO.Path]::GetDirectoryName($destination)) | Out-Null
      $changes.Add(@{ Destination = $destination; Backup = $backup })
      Copy-Item -LiteralPath $file.FullName -Destination $destination -Force
    }
  }

  Start-Process -FilePath $env:FDZL_UPDATE_EXE -WorkingDirectory $target
  Set-Location -LiteralPath $target
  Remove-Item -LiteralPath $work -Recurse -Force -ErrorAction SilentlyContinue
} catch {
  $message = $_.Exception.Message
  $changes.Reverse()
  foreach ($change in $changes) {
    if ($change.Backup) {
      Copy-Item -LiteralPath $change.Backup -Destination $change.Destination -Force -ErrorAction SilentlyContinue
    } else {
      Remove-Item -LiteralPath $change.Destination -Force -ErrorAction SilentlyContinue
    }
  }
  Add-Type -AssemblyName System.Windows.Forms
  [void][Windows.Forms.MessageBox]::Show($message, 'FDZL Update')
  exit 1
}
