# Rechnungsprogramm – E-Mail-Zusatz
# Öffnet im Standard-E-Mail-Programm (Thunderbird, Outlook, …) einen Entwurf mit der Rechnung im Anhang.
# Aufruf: mail.ps1 "rbrechnung:<Base64url-JSON>"  bzw.  mail.ps1 "rbrechnung:test"
# (vom Rechnungstool selbst oder in der Browser-Version über den registrierten rbrechnung:-Link).
param([string]$Link = '')

$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Windows.Forms

function Show-Box([string]$text, [string]$icon = 'Information') {
    [System.Windows.Forms.MessageBox]::Show($text, 'Rechnungsprogramm – E-Mail', 'OK', $icon) | Out-Null
}

function Get-MailClient {
    foreach ($k in 'HKCU:\Software\Clients\Mail', 'HKLM:\Software\Clients\Mail') {
        try { $v = (Get-ItemProperty -Path $k -ErrorAction Stop).'(default)'; if ($v) { return $v } } catch { }
    }
    return ''
}

$mapiCode = @'
using System;
using System.Runtime.InteropServices;
public static class RbMapi {
    [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
    public class MsgW { public int reserved; public string subject; public string noteText; public string messageType; public string dateReceived; public string conversationID; public int flags; public IntPtr originator; public int recipCount; public IntPtr recips; public int fileCount; public IntPtr files; }
    [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
    public class RecipW { public int reserved; public int recipClass; public string name; public string address; public int eIDSize; public IntPtr entryID; }
    [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
    public class FileW { public int reserved; public int flags; public int position; public string path; public string name; public IntPtr fileType; }
    [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Ansi)]
    public class MsgA { public int reserved; public string subject; public string noteText; public string messageType; public string dateReceived; public string conversationID; public int flags; public IntPtr originator; public int recipCount; public IntPtr recips; public int fileCount; public IntPtr files; }
    [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Ansi)]
    public class RecipA { public int reserved; public int recipClass; public string name; public string address; public int eIDSize; public IntPtr entryID; }
    [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Ansi)]
    public class FileA { public int reserved; public int flags; public int position; public string path; public string name; public IntPtr fileType; }

    [DllImport("MAPI32.DLL", CharSet = CharSet.Unicode, EntryPoint = "MAPISendMailW")]
    static extern int SendW(IntPtr sess, IntPtr hwnd, MsgW msg, int flags, int rsv);
    [DllImport("MAPI32.DLL", CharSet = CharSet.Ansi, EntryPoint = "MAPISendMail")]
    static extern int SendA(IntPtr sess, IntPtr hwnd, MsgA msg, int flags, int rsv);

    const int MAPI_LOGON_UI = 0x1, MAPI_DIALOG = 0x8;

    static IntPtr One(object o) { IntPtr p = Marshal.AllocHGlobal(Marshal.SizeOf(o)); Marshal.StructureToPtr(o, p, false); return p; }

    public static int Send(string to, string subject, string body, string path, string name, bool unicode) {
        IntPtr rp = IntPtr.Zero, fp = IntPtr.Zero;
        try {
            if (unicode) {
                var m = new MsgW { subject = subject, noteText = body };
                if (!string.IsNullOrEmpty(to)) { rp = One(new RecipW { recipClass = 1, name = to, address = "SMTP:" + to }); m.recipCount = 1; m.recips = rp; }
                fp = One(new FileW { position = -1, path = path, name = name }); m.fileCount = 1; m.files = fp;
                return SendW(IntPtr.Zero, IntPtr.Zero, m, MAPI_LOGON_UI | MAPI_DIALOG, 0);
            } else {
                var m = new MsgA { subject = subject, noteText = body };
                if (!string.IsNullOrEmpty(to)) { rp = One(new RecipA { recipClass = 1, name = to, address = "SMTP:" + to }); m.recipCount = 1; m.recips = rp; }
                fp = One(new FileA { position = -1, path = path, name = name }); m.fileCount = 1; m.files = fp;
                return SendA(IntPtr.Zero, IntPtr.Zero, m, MAPI_LOGON_UI | MAPI_DIALOG, 0);
            }
        } finally {
            if (rp != IntPtr.Zero) Marshal.FreeHGlobal(rp);
            if (fp != IntPtr.Zero) Marshal.FreeHGlobal(fp);
        }
    }
}
'@

try {
    $data = $Link -replace '^rbrechnung:(//)?', '' -replace '/$', ''

    # --- Build-Test: nur prüfen, ob die MAPI-Schnittstelle übersetzt werden kann
    if ($data -eq 'compile') { Add-Type -TypeDefinition $mapiCode -Language CSharp; Write-Output 'MAPI OK'; exit 0 }

    # --- Selbsttest nach der Einrichtung
    if ($data -eq 'test') {
        $client = Get-MailClient
        if ($client) {
            Show-Box ("E-Mail-Versand ist bereit. ✔`n`nRechnungen werden mit diesem E-Mail-Programm verschickt:`n   $client")
        } else {
            Show-Box "Windows kennt noch kein Standard-E-Mail-Programm.`n`nBitte im E-Mail-Programm (z. B. Thunderbird: Einstellungen › Allgemein › „Als Standard festlegen“) einstellen, dass es das Standard-E-Mail-Programm ist." 'Warning'
        }
        exit 0
    }

    # --- Daten entschlüsseln (Base64url, UTF-8-JSON)
    $b64 = $data.Replace('-', '+').Replace('_', '/')
    switch ($b64.Length % 4) { 2 { $b64 += '==' } 3 { $b64 += '=' } }
    $json = [System.Text.Encoding]::UTF8.GetString([Convert]::FromBase64String($b64))
    $d = $json | ConvertFrom-Json

    # Nur Rechnungs-PDFs anhängen (Schutz vor fremden Links)
    $file = [string]$d.file
    $leaf = [System.IO.Path]::GetFileName($file)
    if (-not ($leaf -match '^(Abschlags)?[Rr]echnung_.+\.pdf$')) { Show-Box 'Diese Datei wird aus Sicherheitsgründen nicht angehängt.' 'Error'; exit 1 }
    # OneDrive: Datei ggf. kurz abwarten
    for ($i = 0; $i -lt 20 -and -not (Test-Path -LiteralPath $file); $i++) { Start-Sleep -Milliseconds 250 }
    if (-not (Test-Path -LiteralPath $file)) {
        Show-Box ("Die Rechnung wurde nicht gefunden:`n$file`n`nWurde der Ordner verschoben? Bitte das Rechnungsprogramm neu öffnen und es nochmal versuchen.") 'Warning'
        exit 1
    }

    if (-not ('RbMapi' -as [type])) { Add-Type -TypeDefinition $mapiCode -Language CSharp }
    $rc = [RbMapi]::Send([string]$d.to, [string]$d.subject, [string]$d.body, $file, $leaf, $true)
    if ($rc -ne 0 -and $rc -ne 1) {
        # älteres E-Mail-Programm ohne Unicode-Schnittstelle
        $rc = [RbMapi]::Send([string]$d.to, [string]$d.subject, [string]$d.body, $file, $leaf, $false)
    }
    if ($rc -ne 0 -and $rc -ne 1 -and [Environment]::Is64BitProcess -and -not $env:RB_32) {
        # 32-Bit-E-Mail-Programm (z. B. älteres Outlook): mit 32-Bit-PowerShell nochmal versuchen
        $ps32 = Join-Path $env:WINDIR 'SysWOW64\WindowsPowerShell\v1.0\powershell.exe'
        if (Test-Path $ps32) {
            $env:RB_32 = '1'
            $p = Start-Process -FilePath $ps32 -ArgumentList @('-NoProfile', '-ExecutionPolicy', 'Bypass', '-WindowStyle', 'Hidden', '-File', "`"$PSCommandPath`"", "`"$Link`"") -WindowStyle Hidden -PassThru -Wait
            exit $p.ExitCode
        }
    }
    if ($rc -ne 0 -and $rc -ne 1) {
        $client = Get-MailClient
        Show-Box ("Das E-Mail-Programm konnte nicht geöffnet werden (Fehler $rc).`n`n" +
            $(if ($client) { "Eingestelltes E-Mail-Programm: $client`n`n" } else { "Es ist kein Standard-E-Mail-Programm eingestellt.`n`n" }) +
            "Tipp: Im E-Mail-Programm einstellen, dass es das Standard-E-Mail-Programm ist. Bis dahin die Rechnung im Rechnungsprogramm mit der Maus in die E-Mail ziehen.") 'Warning'
        exit 2
    }
    exit 0
} catch {
    Show-Box ("Beim Öffnen der E-Mail ist ein Fehler aufgetreten:`n$($_.Exception.Message)`n`nBis das geklärt ist: Rechnung im Rechnungsprogramm mit der Maus in die E-Mail ziehen.") 'Error'
    exit 3
}
