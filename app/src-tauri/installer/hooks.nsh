; Training runs from the installation's own Python and goes on after the app is closed. The
; installer and the uninstaller stop before they change any file while it is running.

; Windows refuses write access to the executable of a running process
!macro GetInUse file result
  StrCpy ${result} 0
  ${If} ${FileExists} "${file}"
    ClearErrors
    FileOpen $R1 "${file}" a
    ${If} ${Errors}
      StrCpy ${result} 1
    ${Else}
      FileClose $R1
    ${EndIf}
  ${EndIf}
!macroend

; Tauri's own check for the running app follows in the sections. It ends the wizard without a
; message when it fails before the first page, so the app is closed here.
!macro StopIfInUse
  check:
  !insertmacro GetInUse "$INSTDIR\${MAINBINARYNAME}.exe" $R0
  ${If} $R0 = 1
    ${IfNot} ${Silent}
      nsis_tauri_utils::StrReplace "$(appRunningOkKill)" "{{product_name}}" "${PRODUCTNAME}"
      Pop $R2
      MessageBox MB_OKCANCEL|MB_ICONEXCLAMATION $R2 IDCANCEL stop
    ${EndIf}
    !insertmacro RestartManager_ShutdownFile "$INSTDIR\${MAINBINARYNAME}.exe" $R0
    ${If} $R0 <> 0
      nsis_tauri_utils::StrReplace "$(failedToKillApp)" "{{product_name}}" "${PRODUCTNAME}"
      Pop $R2
      Goto report
    ${EndIf}
  ${EndIf}

  ; The backend ends with the app, but not in the same instant
  ${For} $R3 1 10
    !insertmacro GetInUse "$INSTDIR\python\python.exe" $R0
    ${IfThen} $R0 = 0 ${|} Return ${|}
    Sleep 200
  ${Next}
  StrCpy $R2 "$(tasksRunning)"

  report:
  ${If} ${Silent}
    !insertmacro WriteErrorToConsole "$R2$\n"
  ${Else}
    MessageBox MB_RETRYCANCEL|MB_ICONEXCLAMATION $R2 IDRETRY check
  ${EndIf}
  stop:
  SetErrorLevel 1
  Quit
!macroend

; The only hook outside a section, where the names used above are defined
!macro NSIS_HOOK_PREFINISHPAGE
  Function StopIfInUse
    !insertmacro StopIfInUse
  FunctionEnd

  Function un.StopIfInUse
    !insertmacro StopIfInUse
  FunctionEnd
!macroend

; Before the first page, as the wizard runs the previous version's uninstaller from one of them
!define MUI_CUSTOMFUNCTION_GUIINIT StopIfInUse

; For silent installs, and for a folder chosen in the wizard
!macro NSIS_HOOK_PREINSTALL
  Call StopIfInUse
!macroend

!macro NSIS_HOOK_PREUNINSTALL
  Call un.StopIfInUse
!macroend

; The uninstaller asks for a language when none is saved, and a silent install saves none
!macro NSIS_HOOK_POSTINSTALL
  WriteRegStr HKCU "${MANUPRODUCTKEY}" "Installer Language" $LANGUAGE
!macroend
