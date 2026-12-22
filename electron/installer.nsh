!include "LogicLib.nsh"

; Use the same close check for Setup and Windows Apps & Features.
!macro checkInstalledProcesses RESULT
  nsExec::Exec '"$PowerShellPath" -NoProfile -NonInteractive -Command "try { $$root = [IO.Path]::GetFullPath($$env:ESTORE_SETUP_INSTALL_DIR).TrimEnd([char]92) + [char]92; $$running = Get-CimInstance Win32_Process -ErrorAction Stop | Where-Object { $$_.ProcessId -ne $$env:ESTORE_SETUP_PID -and $$_.ExecutablePath -and $$_.ExecutablePath.StartsWith($$root, [StringComparison]::OrdinalIgnoreCase) }; if ($$running) { exit 10 }; exit 0 } catch { exit 20 }"'
  Pop ${RESULT}
!macroend

!macro customCheckAppRunning
  Push $1
  System::Call 'kernel32::GetCurrentProcessId() i .r1'
  System::Call 'kernel32::SetEnvironmentVariableW(w "ESTORE_SETUP_PID", w "$1")'
  Pop $1
  System::Call 'kernel32::SetEnvironmentVariableW(w "ESTORE_SETUP_INSTALL_DIR", w "$INSTDIR")'
  !insertmacro checkInstalledProcesses $R0
  ${If} $R0 == 10
    ${If} ${FileExists} "$INSTDIR\${APP_EXECUTABLE_FILENAME}"
      Exec '"$INSTDIR\${APP_EXECUTABLE_FILENAME}" --installer-shutdown'
    ${EndIf}
    StrCpy $R1 0
    estore_wait_for_exit:
      Sleep 500
      !insertmacro checkInstalledProcesses $R0
      IntOp $R1 $R1 + 1
      ${If} $R0 == 10
      ${AndIf} $R1 < 30
        Goto estore_wait_for_exit
      ${EndIf}
  ${EndIf}
  ${If} $R0 != 0
    MessageBox MB_OK|MB_ICONEXCLAMATION "Setup could not confirm E Store has closed. Save your work, exit E Store from its tray, then try again." /SD IDOK
    SetErrorLevel 2
    Quit
  ${EndIf}

  !ifndef BUILD_UNINSTALLER
    ; Recover a prior interruption before taking a new snapshot.
    Call RestoreEStoreData
    ReadRegStr $R2 HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\{C6B500C1-5B3E-4B07-96A9-98BF012E4E19}_is1" "UninstallString"
    ${If} $R2 != ""
      MessageBox MB_OK|MB_ICONSTOP "A legacy Inno Setup installation is registered. Back up your data and contact support to migrate that installation before continuing." /SD IDOK
      SetErrorLevel 2
      Quit
    ${EndIf}
    ReadRegStr $R0 SHELL_CONTEXT "${UNINSTALL_REGISTRY_KEY}" "UninstallString"
    ReadRegStr $R2 HKCU "${UNINSTALL_REGISTRY_KEY}" "UninstallString"
    ${If} $R0 != ""
    ${OrIf} $R2 != ""
      ${IfNot} ${FileExists} "$LOCALAPPDATA\iStore\*.*"
        Goto estore_no_snapshot
      ${EndIf}
      ; Old uninstallers can delete the live tree even with --updated.
      ; Copy first, so cancelling Setup never hides the live data.
      RMDir /r "$LOCALAPPDATA\iStore.setup-copy"
      nsExec::Exec '"$SYSDIR\robocopy.exe" "$LOCALAPPDATA\iStore" "$LOCALAPPDATA\iStore.setup-copy" /E /XJ /R:1 /W:1'
      Pop $R0
      ${If} $R0 != 0
      ${AndIf} $R0 != 1
        MessageBox MB_OK|MB_ICONSTOP "Setup could not back up E Store business data. Check available disk space and try again." /SD IDOK
        SetErrorLevel 2
        Quit
      ${EndIf}
      ClearErrors
      Rename "$LOCALAPPDATA\iStore.setup-copy" "$LOCALAPPDATA\iStore.setup-backup"
      ${If} ${Errors}
        MessageBox MB_OK|MB_ICONSTOP "Setup could not finalize the business data backup." /SD IDOK
        SetErrorLevel 2
        Quit
      ${EndIf}
    ${EndIf}
    estore_no_snapshot:
  !endif
!macroend

!ifndef BUILD_UNINSTALLER
Function RestoreEStoreData
  ${If} ${FileExists} "$LOCALAPPDATA\iStore.update-safety\*.*"
    ${If} ${FileExists} "$LOCALAPPDATA\iStore\*.*"
      MessageBox MB_OK|MB_ICONSTOP "Two E Store data folders were found. Contact support to reconcile them before continuing." /SD IDOK
      SetErrorLevel 2
      Quit
    ${EndIf}
    ClearErrors
    Rename "$LOCALAPPDATA\iStore.update-safety" "$LOCALAPPDATA\iStore"
    ${If} ${Errors}
      Goto estore_restore_failed
    ${EndIf}
  ${EndIf}

  ${If} ${FileExists} "$LOCALAPPDATA\iStore.setup-backup\*.*"
    ; Preserve both copies if the live profile was opened after interruption.
    ; A normal upgrade has identical surviving files from the same snapshot.
    nsExec::Exec '"$SYSDIR\WindowsPowerShell\v1.0\powershell.exe" -NoProfile -NonInteractive -Command "try { $$live = Join-Path $$env:LOCALAPPDATA iStore; $$backup = Join-Path $$env:LOCALAPPDATA iStore.setup-backup; foreach ($$file in (Get-ChildItem -LiteralPath $$backup -File -Force -Recurse -ErrorAction Stop)) { $$target = Join-Path $$live ($$file.FullName.Substring($$backup.Length + 1)); if (Test-Path -LiteralPath $$target) { $$item = Get-Item -LiteralPath $$target -Force -ErrorAction Stop; if ($$item.PSIsContainer -or $$item.Length -ne $$file.Length -or $$item.LastWriteTimeUtc -ne $$file.LastWriteTimeUtc) { exit 10 } } }; exit 0 } catch { exit 20 }"'
    Pop $R0
    ${If} $R0 != 0
      Goto estore_restore_failed
    ${EndIf}
    nsExec::Exec '"$SYSDIR\robocopy.exe" "$LOCALAPPDATA\iStore.setup-backup" "$LOCALAPPDATA\iStore" /E /XJ /XC /XN /XO /R:1 /W:1'
    Pop $R0
    ${If} $R0 == "error"
    ${OrIf} $R0 == "timeout"
    ${OrIf} $R0 >= 8
      Goto estore_restore_failed
    ${EndIf}
    RMDir /r "$LOCALAPPDATA\iStore.setup-backup"
  ${EndIf}
  Return

  estore_restore_failed:
    MessageBox MB_OK|MB_ICONSTOP "Setup could not restore E Store business data. The backup remains in Local AppData. Contact support before opening E Store." /SD IDOK
    SetErrorLevel 2
    Quit
FunctionEnd

!macro customUnInstallCheck
  ${If} $R0 != 0
    Call RestoreEStoreData
    MessageBox MB_OK|MB_ICONSTOP "The previous E Store version could not be removed. Close it and try again." /SD IDOK
    SetErrorLevel 2
    Quit
  ${EndIf}
!macroend

!macro customUnInstallCheckCurrentUser
  !insertmacro customUnInstallCheck
!macroend

!macro customInstall
  Call RestoreEStoreData
!macroend
!endif

!macro customUnInstall
  DetailPrint "Preserving E Store business data and backups."
!macroend
