; rCodex-f（Flutter Desktop）独立 Windows x64 安装脚本（Inno Setup 6）
; 与旧版 Electron 客户端（rCodex / org.rcodex.desktop）完全隔离：
; - 独立 AppId GUID、独立默认安装目录 %LOCALAPPDATA%\Programs\rCodex-f
; - 独立快捷方式与卸载项，仅在安装/卸载时管理 rCodex-f.exe，不影响 rCodex.exe
;
; 用法示例：
;   ISCC.exe /DAppVersion=1.0.0 /DSourceDir="..\..\build\windows\x64\runner\Release" /DOutputDir="..\..\..\..\dist\desktop_flutter\windows" apps\desktop_flutter\windows\installer\rCodex-f.iss

#ifndef AppVersion
  #define AppVersion "1.0.0"
#endif

#ifndef SourceDir
  #define SourceDir "..\..\build\windows\x64\runner\Release"
#endif

#ifndef OutputDir
  #define OutputDir "..\..\..\..\dist\desktop_flutter\windows"
#endif

#define AppName "rCodex-f"
#define AppPublisher "rCodex"
#define AppURL "https://rcodex.org/"
#define AppExeName "rCodex-f.exe"

[Setup]
; 固定独立 GUID，严禁与旧版 Electron 安装器复用
AppId={{15EDC3DE-2139-4A90-A3CD-717703F8A3CB}
AppName={#AppName}
AppVersion={#AppVersion}
AppVerName={#AppName} {#AppVersion}
AppPublisher={#AppPublisher}
AppPublisherURL={#AppURL}
AppSupportURL={#AppURL}
AppUpdatesURL={#AppURL}
DefaultDirName={localappdata}\Programs\{#AppName}
DefaultGroupName={#AppName}
DisableProgramGroupPage=yes
DisableDirPage=no
PrivilegesRequired=lowest
ArchitecturesAllowed=x64compatible
ArchitecturesInstallIn64BitMode=x64compatible
OutputDir={#OutputDir}
OutputBaseFilename=rCodex-f-{#AppVersion}-windows-x64-setup
SetupIconFile=..\runner\resources\app_icon.ico
UninstallDisplayIcon={app}\{#AppExeName}
UninstallDisplayName={#AppName}
Compression=lzma2/normal
SolidCompression=yes
WizardStyle=modern
CloseApplications=yes
CloseApplicationsFilter={#AppExeName}
RestartApplications=no
ChangesEnvironment=no

[Languages]
Name: "english"; MessagesFile: "compiler:Default.isl"

[Tasks]
Name: "desktopicon"; Description: "{cm:CreateDesktopIcon}"; GroupDescription: "{cm:AdditionalIcons}"

[Files]
Source: "{#SourceDir}\*"; DestDir: "{app}"; Flags: ignoreversion recursesubdirs createallsubdirs

[Icons]
Name: "{autoprograms}\{#AppName}"; Filename: "{app}\{#AppExeName}"; IconFilename: "{app}\{#AppExeName}"
Name: "{autodesktop}\{#AppName}"; Filename: "{app}\{#AppExeName}"; IconFilename: "{app}\{#AppExeName}"; Tasks: desktopicon

[Run]
Filename: "{app}\{#AppExeName}"; Description: "{cm:LaunchProgram,{#StringChange(AppName, '&', '&&')}}"; Flags: nowait postinstall skipifsilent
