# Conecta esta PC con el teléfono-servidor de AutoPublicador para administrarlo desde cualquier lugar (por Tailscale).
#
# Hace todo de una vez: busca el teléfono en Tailscale, entra al panel (pide la contraseña del usuario admin),
# actualiza el teléfono si su panel es antiguo, crea una llave SSH propia de esta PC, la autoriza en el teléfono,
# activa SSH (solo con llave, puerto 8022, se mantiene tras reiniciar), configura «ssh autopublicador» y lo prueba.
#
# Uso:  conectar-telefono.bat                       (o)  powershell -ExecutionPolicy Bypass -File conectar-telefono.ps1
#       conectar-telefono.bat -Telefono 100.x.y.z -Usuario admin
param([string]$Telefono = "", [string]$Usuario = "admin")
$ErrorActionPreference = "Stop"
[Console]::OutputEncoding = [Text.Encoding]::UTF8
function Paso($t) { Write-Host "• $t" -ForegroundColor Cyan }
function Bien($t) { Write-Host "✔ $t" -ForegroundColor Green }
function Falla($t) { Write-Host "✖ $t" -ForegroundColor Red; exit 1 }

# ── 1. Herramientas ──
$ssh = Get-Command ssh -ErrorAction SilentlyContinue
$keygen = Get-Command ssh-keygen -ErrorAction SilentlyContinue
if (-not $ssh -or -not $keygen) { Falla "Falta el cliente SSH de Windows: Configuración → Aplicaciones → Características opcionales → Cliente OpenSSH." }

# ── 2. El teléfono en Tailscale ──
if (-not $Telefono) {
  Paso "Buscando el teléfono en Tailscale…"
  $ts = @("$env:ProgramFiles\Tailscale\tailscale.exe", "tailscale") | Where-Object { Get-Command $_ -ErrorAction SilentlyContinue } | Select-Object -First 1
  if (-not $ts) { Falla "No se encontró Tailscale en esta PC. Instálalo, inicia sesión con la misma cuenta del teléfono y vuelve a ejecutar." }
  $estado = & $ts status --json | Out-String | ConvertFrom-Json
  if ($estado.BackendState -ne "Running") { Falla "Tailscale no está conectado en esta PC (ábrelo y conéctalo)." }
  $androides = @($estado.Peer.PSObject.Properties.Value | Where-Object { $_.OS -eq "android" })
  if ($androides.Count -eq 0) { Falla "No hay ningún teléfono Android en tu red de Tailscale. ¿Está Tailscale conectado en el teléfono?" }
  $elegido = $androides | Where-Object { $_.Online } | Select-Object -First 1
  if (-not $elegido) { $elegido = $androides[0] }
  $Telefono = @($elegido.TailscaleIPs | Where-Object { $_ -like "100.*" })[0]
  # Nombre de Tailscale (MagicDNS, «telefono.tailXXXX.ts.net»): no cambia aunque cambie la IP; se usa para SSH
  if ($estado.CurrentTailnet.MagicDNSEnabled -and $elegido.DNSName) { $script:NombreTs = $elegido.DNSName.TrimEnd('.') }
  Bien "Teléfono: $($elegido.HostName) ($Telefono)$(if (-not $elegido.Online) { ' — Tailscale lo ve desconectado, se intenta igual' })"
}
$Panel = "http://${Telefono}:8799"

# ── 3. Entrar al panel ──
Paso "Comprobando el panel ($Panel)…"
try { $ping = Invoke-RestMethod "$Panel/api/ping" -TimeoutSec 10 } catch { Falla "El panel no responde en $Panel. ¿Está el teléfono encendido, con internet y con Tailscale conectado?" }
if ($env:AP_CLAVE_PANEL) { $clave = $env:AP_CLAVE_PANEL } else {  # la variable solo sirve para pruebas automáticas
  $segura = Read-Host "Contraseña del usuario '$Usuario' del panel" -AsSecureString
  $clave = [Runtime.InteropServices.Marshal]::PtrToStringAuto([Runtime.InteropServices.Marshal]::SecureStringToBSTR($segura))
}

function Json($o) { , [Text.Encoding]::UTF8.GetBytes(($o | ConvertTo-Json -Compress -Depth 5)) }  # la coma evita que PowerShell desarme el byte[]
function Error-De($e) { try { (($e.ErrorDetails.Message) | ConvertFrom-Json).error } catch { $e.Exception.Message } }
function Entrar {
  try {
    $r = Invoke-RestMethod "$Panel/api/sesion" -Method Post -Body (Json @{ usuario = $Usuario; clave = $clave }) -ContentType "application/json; charset=utf-8" -SessionVariable s -TimeoutSec 15
  } catch { Falla "No se pudo entrar al panel: $(Error-De $_)" }
  $script:Sesion = $s; $script:Csrf = $r.csrf
  if ($r.rol -ne "admin") { Falla "El usuario '$Usuario' es de solo lectura; usa un administrador." }
}
function Api($metodo, $ruta, $cuerpo = $null, $tiempo = 60) {
  $p = @{ Uri = "$Panel$ruta"; Method = $metodo; WebSession = $script:Sesion; Headers = @{ "X-CSRF" = $script:Csrf }; TimeoutSec = $tiempo }
  if ($null -ne $cuerpo) { $p.Body = Json $cuerpo; $p.ContentType = "application/json; charset=utf-8" }
  Invoke-RestMethod @p
}
Entrar
Bien "Sesión abierta en el panel."

# ── 4. Panel antiguo → actualizar el teléfono primero ──
$tieneLlaves = $true
try { Api Get "/api/ssh-llaves" | Out-Null } catch { if ($_.Exception.Response.StatusCode.value__ -eq 404) { $tieneLlaves = $false } else { throw } }
if (-not $tieneLlaves) {
  Paso "El teléfono tiene una versión anterior del panel: actualizándolo (unos minutos)…"
  try { $t = Api Post "/api/acciones/actualizar" } catch { Falla "No se pudo iniciar la actualización: $(Error-De $_)" }
  do { Start-Sleep 3; try { $t = Api Get "/api/tareas/$($t.id)" } catch { } } while ($t.estado -eq "en curso")
  if ($t.estado -ne "terminada") { $t.salida | Select-Object -Last 8 | ForEach-Object { Write-Host "   $_" }; Falla "La actualización no terminó bien (el teléfono volvió solo a la versión anterior)." }
  Paso "Esperando a que el panel se reinicie con la versión nueva…"
  $listo = $false
  foreach ($i in 1..40) { Start-Sleep 3; try { if ((Invoke-RestMethod "$Panel/api/ping" -TimeoutSec 5).version -ne $ping.version) { $listo = $true; break } } catch { } }
  if (-not $listo) { Falla "El panel no volvió con la versión nueva. Revisa en Termux: autopublicador admin-registro" }
  Entrar
  Bien "Teléfono actualizado."
}

# ── 5. Llave SSH de esta PC ──
$dirSsh = Join-Path $HOME ".ssh"
$llave = Join-Path $dirSsh "autopublicador_ed25519"
if (-not (Test-Path $dirSsh)) { New-Item -ItemType Directory $dirSsh | Out-Null }
if (-not (Test-Path $llave)) {
  Paso "Creando la llave SSH de esta PC…"
  # Una sola cadena de argumentos: así la frase vacía (-N "") llega igual en Windows PowerShell 5 y en PowerShell 7
  Start-Process $keygen.Source -ArgumentList "-q -t ed25519 -N `"`" -C `"autopublicador-$env:COMPUTERNAME`" -f `"$llave`"" -Wait -NoNewWindow
  if (-not (Test-Path "$llave.pub")) { Falla "No se pudo crear la llave SSH." }
}
$publica = (Get-Content "$llave.pub" -Raw).Trim()
try { $r = Api Post "/api/ssh-llaves" @{ llave = $publica } } catch { Falla "El teléfono no aceptó la llave: $(Error-De $_)" }
Bien "Llave autorizada en el teléfono ($($r.llave.huella))."

# ── 6. Activar SSH (queda guardado: se enciende solo tras reiniciar el teléfono) ──
Paso "Activando SSH en el teléfono (la primera vez instala OpenSSH, puede tardar)…"
try { $r = Api Put "/api/config" @{ valores = @{ SSH = "1" } } 300 } catch {
  try { ($_.ErrorDetails.Message | ConvertFrom-Json).salida | Select-Object -Last 8 | ForEach-Object { Write-Host "   $_" } } catch { }
  Falla "El teléfono no pudo encender SSH (la configuración quedó como estaba). Prueba en Termux: autopublicador ssh-iniciar"
}
Bien "SSH activado (puerto 8022, solo con llave)."

# ── 7. «ssh autopublicador» en esta PC ──
$config = Join-Path $dirSsh "config"
$Destino = if ($script:NombreTs) { $script:NombreTs } else { $Telefono }
$bloque = @"
# >>> autopublicador (lo escribe conectar-telefono.ps1)
Host autopublicador
  HostName $Destino
  HostKeyAlias autopublicador
  Port 8022
  User termux
  IdentityFile ~/.ssh/autopublicador_ed25519
  IdentitiesOnly yes
  ServerAliveInterval 30
  ServerAliveCountMax 4
Host autopublicador-escritorio
  HostName $Destino
  HostKeyAlias autopublicador
  Port 8022
  User termux
  IdentityFile ~/.ssh/autopublicador_ed25519
  IdentitiesOnly yes
  ServerAliveInterval 30
  LocalForward 5901 127.0.0.1:5901
# <<< autopublicador
"@
$actual = if (Test-Path $config) { Get-Content $config -Raw } else { "" }
if ($null -eq $actual) { $actual = "" }
$actual = [regex]::Replace($actual, "(?s)# >>> autopublicador.*?# <<< autopublicador\r?\n?", "")
# Sin BOM y con saltos LF: ssh no lee bien un config con BOM
[IO.File]::WriteAllText($config, ($actual.TrimEnd() + "`n`n" + $bloque.Replace("`r`n", "`n") + "`n").TrimStart(), (New-Object Text.UTF8Encoding($false)))
Bien "Configurado: «ssh autopublicador» en $config"

# ── 8. Prueba real ──
Paso "Probando la conexión SSH…"
$okSsh = $false
foreach ($i in 1..5) {
  & $ssh.Source -o BatchMode=yes -o StrictHostKeyChecking=accept-new -o ConnectTimeout=10 autopublicador "autopublicador estado"
  if ($LASTEXITCODE -eq 0) { $okSsh = $true; break }
  Start-Sleep 3
}
if (-not $okSsh) { Falla "SSH no respondió. En el panel mira «Procesos» (sshd) o en Termux: autopublicador ssh-iniciar" }

Write-Host ""
Bien "Listo. Desde esta PC, en cualquier lugar con internet y Tailscale conectado:"
Write-Host @"
   Panel web ..................... $Panel
   App ........................... http://${Telefono}:8790/AutoPublicador/
   Consola de Termux ............. ssh autopublicador
   Un comando suelto ............. ssh autopublicador "autopublicador estado"
   Registro en vivo .............. ssh autopublicador "autopublicador registro -f"
   Copiar archivos ............... scp archivo.txt autopublicador:~/
   Escritorio de Kali (VNC) ...... ssh autopublicador-escritorio   y en el visor VNC: localhost:5901
   Quitar el acceso de esta PC ... panel → Llaves SSH → Quitar
"@
