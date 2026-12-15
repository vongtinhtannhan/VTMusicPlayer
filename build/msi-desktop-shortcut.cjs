// electron-builder `msiProjectCreated` hook: makes the desktop shortcut optional in the MSI.
//
// electron-builder always puts the desktop shortcut on the main executable's file entry. This
// moves it into a component of its own that is installed only when CREATE_DESKTOP_SHORTCUT = 1,
// and adds a wizard page (after the install-scope / folder page) with a checkbox for it, ticked
// by default. Silent installs keep the default; pass CREATE_DESKTOP_SHORTCUT=0 to skip it.
//
// Every edit asserts its anchor, so an electron-builder template change fails the build here
// instead of producing an installer without the option.

const fs = require('node:fs');

// Fixed so upgrades treat the shortcut as the same component.
const COMPONENT_GUID = '{8F52CE57-6F85-404C-B9EF-F359ECE9F109}';

function replaceOnce(text, pattern, replacement, what) {
  const matches = text.match(new RegExp(pattern.source, pattern.flags.includes('g') ? pattern.flags : `${pattern.flags}g`));
  if (!matches || matches.length !== 1) {
    throw new Error(`msi-desktop-shortcut: expected exactly one ${what} in project.wxs, found ${matches ? matches.length : 0}`);
  }
  return text.replace(pattern, replacement);
}

const escapeXml = (value) => value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

module.exports = async function msiProjectCreated(projectFile) {
  let wxs = fs.readFileSync(projectFile, 'utf8');

  // 1. Take the desktop shortcut off the main executable, keeping its name and icon.
  const shortcut = /\s*<Shortcut Id="desktopShortcut" Directory="DesktopFolder" Name="([^"]+)" WorkingDirectory="APPLICATIONFOLDER" Advertise="yes" Icon="([^"]+)"\/>/;
  const found = shortcut.exec(wxs);
  if (!found) throw new Error('msi-desktop-shortcut: desktop shortcut not found; is msi.createDesktopShortcut enabled?');
  const [, shortcutName, iconId] = found;
  wxs = replaceOnce(wxs, shortcut, '', 'desktop shortcut');
  const exeName = /<File Name="([^"]+)"[^>]*Id="mainExecutable"/.exec(wxs);
  if (!exeName) throw new Error('msi-desktop-shortcut: main executable not found');

  // 2. A conditional component for it. A non-advertised shortcut needs a registry key path.
  const component = `
    <DirectoryRef Id="DesktopFolder">
      <Component Id="DesktopShortcutComponent" Guid="${COMPONENT_GUID}">
        <Condition>CREATE_DESKTOP_SHORTCUT = 1</Condition>
        <Shortcut Id="desktopShortcut" Name="${shortcutName}" Target="[APPLICATIONFOLDER]${exeName[1]}" WorkingDirectory="APPLICATIONFOLDER" Icon="${iconId}"/>
        <RegistryValue Root="HKCU" Key="Software\\${escapeXml(shortcutName)}" Name="DesktopShortcut" Type="integer" Value="1" KeyPath="yes"/>
      </Component>
    </DirectoryRef>
`;
  wxs = replaceOnce(wxs, /<ComponentGroupRef Id="ProductComponents"\/>/, '<ComponentGroupRef Id="ProductComponents"/>\n      <ComponentRef Id="DesktopShortcutComponent"/>', 'product feature');
  wxs = replaceOnce(wxs, /(\s*)<ComponentGroup Id="ProductComponents"/, `${component}$1<ComponentGroup Id="ProductComponents"`, 'product component group');

  // 3. The property (ticked by default) and the wizard page.
  const page = `
    <Property Id="CREATE_DESKTOP_SHORTCUT" Value="1" Secure="yes"/>
    <UI>
      <Dialog Id="DesktopShortcutDlg" Width="370" Height="270" Title="!(loc.InstallDirDlg_Title)">
        <Control Id="BannerBitmap" Type="Bitmap" X="0" Y="0" Width="370" Height="44" TabSkip="no" Text="!(loc.InstallDirDlgBannerBitmap)"/>
        <Control Id="BannerLine" Type="Line" X="0" Y="44" Width="370" Height="0"/>
        <Control Id="Title" Type="Text" X="15" Y="6" Width="200" Height="15" Transparent="yes" NoPrefix="yes" Text="{\\WixUI_Font_Title}Shortcuts"/>
        <Control Id="Description" Type="Text" X="25" Y="23" Width="280" Height="15" Transparent="yes" NoPrefix="yes" Text="Choose where [ProductName] can be started from."/>
        <Control Id="CreateDesktopShortcut" Type="CheckBox" X="20" Y="64" Width="330" Height="18" Property="CREATE_DESKTOP_SHORTCUT" CheckBoxValue="1" Text="Create a [ProductName] desktop shortcut"/>
        <Control Id="StartMenuNote" Type="Text" X="37" Y="86" Width="310" Height="30" NoPrefix="yes" Text="A Start menu shortcut is always created."/>
        <Control Id="BottomLine" Type="Line" X="0" Y="234" Width="370" Height="0"/>
        <Control Id="Back" Type="PushButton" X="180" Y="243" Width="56" Height="17" Text="!(loc.WixUIBack)"/>
        <Control Id="Next" Type="PushButton" X="236" Y="243" Width="56" Height="17" Default="yes" Text="!(loc.WixUINext)"/>
        <Control Id="Cancel" Type="PushButton" X="304" Y="243" Width="56" Height="17" Cancel="yes" Text="!(loc.WixUICancel)">
          <Publish Event="SpawnDialog" Value="CancelDlg">1</Publish>
        </Control>
      </Dialog>
      <Publish Dialog="DesktopShortcutDlg" Control="Back" Event="NewDialog" Value="InstallScopeDlg" Order="1">WixAppFolder = "WixPerUserFolder"</Publish>
      <Publish Dialog="DesktopShortcutDlg" Control="Back" Event="NewDialog" Value="InstallDirDlg" Order="2">WixAppFolder = "WixPerMachineFolder"</Publish>
      <Publish Dialog="DesktopShortcutDlg" Control="Next" Event="NewDialog" Value="VerifyReadyDlg" Order="1">1</Publish>
    </UI>
`;
  wxs = replaceOnce(wxs, /(\s*)<UIRef Id="WixUI_InstallDir"\/>/, `${page}$1<UIRef Id="WixUI_InstallDir"/>`, 'WixUI_InstallDir reference');

  // 4. Route the wizard through the page: scope (per user) / folder (per machine) → shortcuts → ready.
  wxs = replaceOnce(
    wxs,
    /(<Publish Dialog="InstallScopeDlg" Control="Next" Event="NewDialog" Value=")VerifyReadyDlg(" Order="6">WixAppFolder = "WixPerUserFolder"<\/Publish>)/,
    '$1DesktopShortcutDlg$2',
    'install-scope Next (per user)',
  );
  // WixUI_InstallDir's own InstallDirDlg Next also opens VerifyReadyDlg (Order 4, once the path
  // is valid). The last NewDialog event wins, so ours runs after it (Order 5) with the same
  // condition; an invalid folder then still shows WixUI's "invalid folder" message.
  wxs = replaceOnce(
    wxs,
    /<Publish Dialog="InstallDirDlg" Control="Next" Event="NewDialog" Value="VerifyReadyDlg" Order="2">1<\/Publish>/,
    '<Publish Dialog="InstallDirDlg" Control="Next" Event="NewDialog" Value="DesktopShortcutDlg" Order="5">WIXUI_DONTVALIDATEPATH OR WIXUI_INSTALLDIR_VALID="1"</Publish>',
    'install-folder Next',
  );
  wxs = replaceOnce(
    wxs,
    /(<Publish Dialog="VerifyReadyDlg" Control="Back" Event="NewDialog" Value=")InstallScopeDlg(" Order="2">NOT Installed<\/Publish>)/,
    '$1DesktopShortcutDlg$2',
    'ready-page Back',
  );

  fs.writeFileSync(projectFile, wxs, 'utf8');
};
