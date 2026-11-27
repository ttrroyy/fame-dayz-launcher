!include nsDialogs.nsh

!ifdef BUILD_UNINSTALLER
Var FdzlSettingsCheck
Var FdzlRemoveSettings

!macro FdzlConfirmPage
  UninstPage custom un.FdzlConfirm un.FdzlConfirmLeave

  Function un.FdzlConfirm
    nsDialogs::Create 1018
    Pop $0
    ${If} $0 == error
      Quit
    ${EndIf}
    ${If} $LANGUAGE == 1049
      StrCpy $1 "Удалить лаунчер?"
      StrCpy $2 "Удалить настройки"
      StrCpy $3 "Удалить"
    ${ElseIf} $LANGUAGE == 1058
      StrCpy $1 "Видалити лаунчер?"
      StrCpy $2 "Видалити налаштування"
      StrCpy $3 "Видалити"
    ${Else}
      StrCpy $1 "Uninstall the launcher?"
      StrCpy $2 "Remove settings"
      StrCpy $3 "Uninstall"
    ${EndIf}
    !insertmacro MUI_HEADER_TEXT "$1" "FDZL"
    ${NSD_CreateCheckbox} 0 14u 100% 12u "$2"
    Pop $FdzlSettingsCheck
    ${NSD_SetState} $FdzlSettingsCheck $FdzlRemoveSettings
    GetDlgItem $0 $HWNDPARENT 1
    SendMessage $0 ${WM_SETTEXT} 0 "STR:$3"
    nsDialogs::Show
  FunctionEnd

  Function un.FdzlConfirmLeave
    ${NSD_GetState} $FdzlSettingsCheck $FdzlRemoveSettings
  FunctionEnd
!macroend
!endif
