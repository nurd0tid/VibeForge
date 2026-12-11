!macro customWelcomePage
  !define MUI_WELCOMEPAGE_TITLE "Install VibeForge"
  !define MUI_WELCOMEPAGE_TEXT "Published by nurd0tid. VibeForge has no Windows publisher certificate, so Windows shows $\"Windows protected your PC$\" and says the publisher is unknown. That screen is expected.$\r$\n$\r$\nOn that screen, click More info, then Run anyway.$\r$\n$\r$\nIf you are seeing this page, that step is already done. Click Next. VibeForge installs for this user and adds a Start menu shortcut."
  !insertmacro MUI_PAGE_WELCOME
!macroend

!macro customInstallMode
  StrCpy $isForceCurrentInstall "1"
!macroend

!macro customInstallmode
  !insertmacro customInstallMode
!macroend
