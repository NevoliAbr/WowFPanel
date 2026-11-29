# ☁️ Desplegar el monitor GRATIS (sin gastar nada)

Esta app **no** encaja en Vercel/Netlify/Heroku-free ni en los planes gratis que se "duermen":
necesita un **proceso siempre encendido**, un **disco persistente** (la base SQLite con el
histórico) y un **segundo servicio** (el predictor de IA). Si el servicio se duerme o pierde el
disco, pierdes el histórico y se apaga la captura horaria.

Hay **dos caminos de $0 reales**. Los dos corren el **mismo `docker compose`** de este repo.

---

## ✅ Opción A — Tu PC + Cloudflare Tunnel  (la más fácil)

Ideal si ya lo tienes corriendo en tu PC. Le pones una **URL pública con HTTPS** sin abrir
puertos del router ni exponer tu IP.

### 1) Deja el monitor corriendo
```bash
docker compose up -d --build
# comprueba: http://localhost:8080
```

### 2) Instala cloudflared
- **Windows:** `winget install Cloudflare.cloudflared`
- **Linux/macOS:** ver <https://developers.cloudflare.com/cloudflare-one/connections/connect-networks/downloads/>

### 3a) URL rápida (temporal, sin cuenta)
```bash
cloudflared tunnel --url http://localhost:8080
```
Te imprime una URL `https://<algo>.trycloudflare.com` al instante. **Gratis, HTTPS, sin tarjeta.**
Mientras ese comando siga abierto, la URL funciona. Perfecto para enseñarlo o uso personal.

### 3b) URL fija con tu dominio (opcional, también gratis)
```bash
cloudflared tunnel login
cloudflared tunnel create wow
# enruta tu-dominio.com -> http://localhost:8080 y corre el túnel como servicio
cloudflared tunnel route dns wow tu-dominio.com
cloudflared tunnel run wow
```

### Recomendado al exponerlo
Enciende el **modo público** para que los visitantes miren pero no toquen tus datos. En `.env`:
```env
PUBLIC_MODE=true
ADMIN_TOKEN=pon-aqui-algo-largo-y-secreto   # tú editas entrando con ?admin=ESE_TOKEN
```
y reinicia: `docker compose up -d --build ah-monitor`.

**Pros:** gratis, en minutos, seguro. **Contra:** si **apagas el PC**, la URL se cae.
(En una laptop puedes ajustar la energía para que no se suspenda con la tapa cerrada y con
corriente, así Docker sigue vivo.)

---

## ✅ Opción B — Oracle Cloud "Always Free"  (24/7 sin tu PC)

Una máquina virtual **gratis para siempre** (familia ARM Ampere A1). Corre el mismo Docker y
queda online aunque apagues tu PC. Pide **tarjeta solo para verificar** (no cobra en el tier
Always Free). Dos avisos: (1) en 2026 recortaron el tamaño del tier gratis, pero sigue siendo
suficiente; (2) la capacidad ARM a veces "no está disponible" y hay que reintentar.

### Runbook completo (URL fija + HTTPS, todo gratis)

**Stack:** VM ARM de Oracle · **DuckDNS** (subdominio gratis) · **Caddy** (HTTPS automático).
Este repo ya trae `docker-compose.prod.yml` y `Caddyfile` para el HTTPS.

**1) Crear la VM (Always Free)**
- Cuenta en <https://www.oracle.com/cloud/free/> (pide tarjeta solo para verificar).
- Crea instancia **VM.Standard.A1.Flex** (ARM), imagen **Ubuntu 22.04 (aarch64)**, marcada **Always Free**.
  Si sale *"out of capacity"*, reintenta o cambia de *Availability Domain*.
- Guarda la **clave SSH** y anota la **IP pública** (resérvala como *static* para que no cambie).

**2) Abrir puertos**
- En la *Security List* de la subred (o NSG), añade reglas de *ingress* para **TCP 80 y 443** desde `0.0.0.0/0`.
- En la VM, Ubuntu a veces trae firewall propio:
  ```bash
  sudo iptables -I INPUT -p tcp --dport 80  -j ACCEPT
  sudo iptables -I INPUT -p tcp --dport 443 -j ACCEPT
  sudo netfilter-persistent save 2>/dev/null || true
  ```

**3) Subdominio gratis con DuckDNS**
- Entra en <https://www.duckdns.org> (login con Google/GitHub), crea un subdominio (ej. `wowfpanel`).
- Ponle la **IP pública** de tu VM → te queda `wowfpanel.duckdns.org`.

**4) Instalar Docker + traer el proyecto** (por SSH)
```bash
sudo apt update && sudo apt install -y git
git clone https://github.com/TU_USUARIO/WowFPanel.git && cd WowFPanel
chmod +x instalar-en-servidor.sh && ./instalar-en-servidor.sh   # instala Docker
exit   # cierra SSH y vuelve a entrar (para los permisos de docker)
```

**5) Configurar**
```bash
cd WowFPanel
cp .env.example .env && nano .env     # credenciales de Blizzard + PUBLIC_MODE=true
nano Caddyfile                        # cambia TU-SUBDOMINIO.duckdns.org por el tuyo
```

**6) Arrancar con HTTPS**
```bash
docker compose -f docker-compose.yml -f docker-compose.prod.yml up -d --build
```
Caddy saca el certificado solo en ~1 min. **Listo: `https://wowfpanel.duckdns.org`** 24/7. 🎉

> Para actualizar luego: `git pull && docker compose -f docker-compose.yml -f docker-compose.prod.yml up -d --build`.

**Pros:** 24/7, HTTPS, URL fija, independiente de tu PC. **Contra:** más setup y pide tarjeta para verificar.

---

## ❌ Por qué NO Vercel / Netlify / Render-free / Railway-free

| Plataforma | Problema para esta app |
|---|---|
| **Vercel / Netlify** | *Serverless*: no hay proceso siempre encendido para el cron horario, el disco es efímero/solo-lectura (la SQLite se borraría) y no corren el servicio Python. |
| **Render (free)** | Se duerme a los 15 min de inactividad y **no** tiene disco persistente gratis → se pierde el histórico y se apaga la captura. |
| **Railway (free)** | El plan $0 es ~$1/mes y **se duerme**; para "siempre encendido" hay que pagar el plan Hobby (~$5/mes). |
| **Fly.io** | Pide tarjeta y el tier gratis quedó recortado/ambiguo; acaba siendo de pago. |

Para **$0 reales con histórico**, quédate con la **Opción A** (lo más fácil) o la **B**.
