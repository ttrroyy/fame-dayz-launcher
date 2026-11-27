!include "${__FILEDIR__}\uninstall-files.nsh"
!include "${__FILEDIR__}\uninstall-pages.nsh"

!include LogicLib.nsh
!include FileFunc.nsh

!macro customInstall
  Push $0
  FileOpen $0 "$INSTDIR\resources\fdzl-installed" w
  FileClose $0
  Pop $0
!macroend

!macro customUnWelcomePage
  !insertmacro FdzlConfirmPage
!macroend

!macro customHeader
  ShowUninstDetails hide
!macroend

!macro customUnInit
  StrCpy $FdzlRemoveSettings ${BST_UNCHECKED}
!macroend

!macro customUnInstall
  ${IfNot} ${isUpdated}
    SetShellVarContext current
    ${GetParent} "$LOCALAPPDATA\${APP_INSTALLER_STORE_FILE}" $0
    !insertmacro FdzlDirectory "$0"
      Delete "$LOCALAPPDATA\${APP_INSTALLER_STORE_FILE}"
      RMDir "$0"
    ${EndIf}
    ${If} $FdzlRemoveSettings == ${BST_CHECKED}
      Push "$APPDATA\FDZL"
      Call un.RemoveFdzlProfile
    ${EndIf}
    ${If} $installMode == "all"
      SetShellVarContext all
    ${EndIf}
  ${EndIf}
!macroend
