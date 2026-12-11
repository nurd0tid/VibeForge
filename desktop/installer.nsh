!macro customWelcomePage
  !define MUI_WELCOMEPAGE_TITLE "Install VibeForge"
  !define MUI_WELCOMEPAGE_TEXT "Published by nurd0tid. VibeForge has no Windows publisher certificate, so Windows shows $\"Windows protected your PC$\" and says the publisher is unknown. That screen is expected.$\r$\n$\r$\nOn that screen, click More info, then Run anyway.$\r$\n$\r$\nIf VibeForge is already installed, this replaces it. Close VibeForge first. The name in Apps is VibeForge. The version is listed beside it.$\r$\n$\r$\nClick Next. You can add a desktop icon on the following screen. A Start menu shortcut is always added."
  !insertmacro MUI_PAGE_WELCOME
!macroend

!ifndef BUILD_UNINSTALLER
  !include nsDialogs.nsh

  Var DesktopShortcutDialog
  Var DesktopShortcutCheckbox
  Var CreateDesktopShortcut

  !macro customPageAfterChangeDir
    Page custom vfDesktopPageCreate vfDesktopPageLeave
  !macroend

  Function vfDesktopPageCreate
    nsDialogs::Create 1018
    Pop $DesktopShortcutDialog
    ${If} $DesktopShortcutDialog == error
      Abort
    ${EndIf}
    ${NSD_CreateLabel} 0 0 100% 24u "Add a VibeForge icon to the desktop. You can still open the app from the Start menu if you leave this off."
    Pop $0
    ${NSD_CreateCheckbox} 0 32u 100% 12u "Create a desktop shortcut"
    Pop $DesktopShortcutCheckbox
    ${NSD_SetState} $DesktopShortcutCheckbox ${BST_CHECKED}
    nsDialogs::Show
  FunctionEnd

  Function vfDesktopPageLeave
    ${NSD_GetState} $DesktopShortcutCheckbox $CreateDesktopShortcut
  FunctionEnd

  !macro customInstall
    ${If} $CreateDesktopShortcut == ${BST_CHECKED}
      CreateShortCut "$newDesktopLink" "$appExe" "" "$appExe" 0 "" "" "${APP_DESCRIPTION}"
      ClearErrors
      WinShell::SetLnkAUMI "$newDesktopLink" "${APP_ID}"
    ${EndIf}
  !macroend
!endif

!macro customInstallMode
  StrCpy $isForceCurrentInstall "1"
!macroend
