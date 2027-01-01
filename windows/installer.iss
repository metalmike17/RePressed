; Builds RePressed-Setup.exe from the folder made by build.ps1. Installs for the current user, no administrator needed.
#ifndef Version
  #define Version "0.0.0"
#endif
[Setup]
AppId={{6B0F1C52-5E0B-4B0E-9A43-5B7D4C1E8A27}
AppName=RePressed
AppVersion={#Version}
AppPublisher=metalmike17
AppPublisherURL=https://github.com/metalmike17/RePressed
DefaultDirName={autopf}\RePressed
PrivilegesRequired=lowest
ArchitecturesAllowed=x64compatible
ArchitecturesInstallIn64BitMode=x64compatible
MinVersion=10.0
DisableProgramGroupPage=yes
SetupIconFile=repressed.ico
UninstallDisplayIcon={app}\repressed.ico
WizardStyle=modern
Compression=lzma2
SolidCompression=yes
OutputDir=..\dist
OutputBaseFilename=RePressed-Setup
[Tasks]
Name: desktop; Description: "Put an icon on the desktop"
[Files]
Source: "..\dist\RePressed\*"; DestDir: "{app}"; Flags: recursesubdirs ignoreversion
[Icons]
Name: "{autoprograms}\RePressed"; Filename: "{app}\bin\node.exe"; Parameters: """{app}\server.js"" --open"; WorkingDir: "{app}"; IconFilename: "{app}\repressed.ico"; Flags: runminimized
Name: "{autodesktop}\RePressed"; Filename: "{app}\bin\node.exe"; Parameters: """{app}\server.js"" --open"; WorkingDir: "{app}"; IconFilename: "{app}\repressed.ico"; Flags: runminimized; Tasks: desktop
[Run]
Filename: "{app}\bin\node.exe"; Parameters: """{app}\server.js"" --open"; WorkingDir: "{app}"; Description: "Open RePressed"; Flags: postinstall nowait skipifsilent runminimized
[UninstallDelete]
; The vocal separator can be downloaded again. Albums, in the folder next to it, are kept.
Type: filesandordirs; Name: "{localappdata}\repressed\ai"
