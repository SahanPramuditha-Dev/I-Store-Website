; ============================================================
;  E Store -- Inno Setup Installer Script
;  Version: 1.1.130
;  To update the version, change MyAppVersion below,
;  then run build-setup.bat to rebuild the installer.
; ============================================================

#define MyAppName       "E Store"
#define MyAppVersion     "1.1.130"
#define MyAppPublisher  "E Store"
#define MyAppURL        "https://github.com/SahanPramuditha-Dev/I-Store-Website"
#define MyAppExeName    "E Store.exe"
#define MyAppSourceDir  "..\dist-electron\win-unpacked"

; -- Setup Section -----------------------------------------------------------
[Setup]
; Unique GUID -- do NOT change once released (identifies this app to Windows)
AppId={{C6B500C1-5B3E-4B07-96A9-98BF012E4E19}
AppName={#MyAppName}
AppVersion={#MyAppVersion}
AppVerName={#MyAppName} v{#MyAppVersion}
AppPublisher={#MyAppPublisher}
AppPublisherURL={#MyAppURL}
AppSupportURL={#MyAppURL}
AppUpdatesURL={#MyAppURL}

; Install per-user so business data remains in the user's AppData and is not
; overwritten by future upgrades or by another account on the same machine.
DefaultDirName={userappdata}\{#MyAppName}
UsePreviousAppDir=no
DefaultGroupName={#MyAppName}

; Per-user installs do not require elevation and preserve the business data
; root in the current user's LocalAppData profile.
PrivilegesRequired=lowest
CloseApplications=yes
CloseApplicationsFilter=E Store.exe,IStoreBackend.exe


OutputDir=..\dist-electron
OutputBaseFilename=E-Store-Legacy-Inno-Setup-{#MyAppVersion}

; Compression -- lzma2/max balances size vs speed
Compression=lzma2/max
SolidCompression=yes

; Visual
WizardStyle=modern
WizardResizable=yes
ShowLanguageDialog=no

; Minimum Windows version: Windows 10 (Electron 31 requirement)
MinVersion=10.0

; -- Languages ---------------------------------------------------------------
[Languages]
Name: "english"; MessagesFile: "compiler:Default.isl"

; -- Installation Tasks ------------------------------------------------------
[Tasks]
Name: "desktopicon"; Description: "{cm:CreateDesktopIcon}"; GroupDescription: "{cm:AdditionalIcons}"; Flags: unchecked
Name: "startupicon"; Description: "Launch E Store at Windows startup"; GroupDescription: "Startup"; Flags: unchecked

; -- Files to Install --------------------------------------------------------
[Files]
Source: "{#MyAppSourceDir}\*"; DestDir: "{app}"; Flags: ignoreversion recursesubdirs createallsubdirs

; -- Shortcuts ---------------------------------------------------------------
[Icons]
Name: "{group}\{#MyAppName}"; Filename: "{app}\{#MyAppExeName}"
Name: "{group}\{cm:UninstallProgram,{#MyAppName}}"; Filename: "{uninstallexe}"
Name: "{autodesktop}\{#MyAppName}"; Filename: "{app}\{#MyAppExeName}"; Tasks: desktopicon
Name: "{userstartup}\{#MyAppName}"; Filename: "{app}\{#MyAppExeName}"; Tasks: startupicon

; -- Registry ----------------------------------------------------------------
[Registry]
Root: HKCU; Subkey: "Software\{#MyAppName}"; ValueType: string; ValueName: "InstallPath"; ValueData: "{app}"; Flags: uninsdeletekey

; -- Run After Install -------------------------------------------------------
[Run]
Filename: "{app}\{#MyAppExeName}"; Description: "{cm:LaunchProgram,{#StringChange(MyAppName, '&', '&&')}}"; Flags: nowait postinstall skipifsilent

; -- Cleanup on Uninstall ----------------------------------------------------
[UninstallDelete]
; Preserve business data by default. The application writes its runtime data to
; %LOCALAPPDATA%\iStore and should not be deleted during uninstall unless the
; operator explicitly requests a full reset.
; Type: filesandordirs; Name: "{userappdata}\iStore"

[Code]
function ExecuteAndCaptureOutput(const Cmd, Params, OutputFile: String): Boolean;
var
  ResultCode: Integer;
begin
  Result := Exec('cmd.exe', '/C ' + Cmd + ' ' + Params + ' > "' + OutputFile + '" 2>&1', '', SW_HIDE, ewWaitUntilTerminated, ResultCode);
end;

function IsProcessRunning(const ProcessName: String): Boolean;
var
  TempFile: String;
  Output: String;
begin
  TempFile := ExpandConstant('{tmp}\process_check.txt');
  Result := False;
  if ExecuteAndCaptureOutput('tasklist', '/FI "IMAGENAME eq ' + ProcessName + '" /NH', TempFile) then
  begin
    if LoadStringFromFile(TempFile, Output) then
      Result := Pos(ProcessName, Output) > 0;
  end;
end;

function CanReplaceFiles(): Boolean;
begin
  Result := not (IsProcessRunning('IStoreBackend.exe') or IsProcessRunning('E Store.exe'));
  if not Result then
    SuppressibleMsgBox('Save your work, exit E Store from the tray, and try again.', mbError, MB_OK, IDOK);
end;

function InitializeUninstall(): Boolean;
begin
  Result := CanReplaceFiles();
end;

function InitializeSetup(): Boolean;
begin
  Result := CanReplaceFiles();
end;
