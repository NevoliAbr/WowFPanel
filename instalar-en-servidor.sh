#!/usr/bin/env bash
# =============================================================================
#  Instalador para servidor Ubuntu/Debian (AWS, VPS, etc.)
#  Instala Docker + Docker Compose y deja el monitor listo para arrancar.
#  Uso:   chmod +x instalar-en-servidor.sh && ./instalar-en-servidor.sh
# =============================================================================
set -e

echo "==> 1/4  Instalando Docker (puede pedir tu contraseña sudo)..."
if ! command -v docker >/dev/null 2>&1; then
  curl -fsSL https://get.docker.com | sudo sh
else
  echo "    Docker ya estaba instalado. OK."
fi

echo "==> 2/4  Dando permisos de Docker a tu usuario ($USER)..."
sudo usermod -aG docker "$USER" || true
sudo systemctl enable docker || true
sudo systemctl start docker || true

echo "==> 3/4  Comprobando Docker Compose..."
if docker compose version >/dev/null 2>&1; then
  echo "    Docker Compose disponible. OK."
else
  echo "    Instalando el plugin de Compose..."
  sudo apt-get update -y && sudo apt-get install -y docker-compose-plugin
fi

echo "==> 4/4  Preparando configuración..."
if [ ! -f .env ]; then
  if [ -f .env.example ]; then
    cp .env.example .env
    echo "    Creé un .env a partir de .env.example."
    echo "    >>> EDÍTALO y pon tus credenciales de Blizzard:  nano .env"
  else
    echo "    (No encontré .env.example; crea el .env a mano.)"
  fi
else
  echo "    Ya existe un .env. No lo toco."
fi

echo ""
echo "============================================================"
echo "  Casi listo. Haz esto:"
echo "   1) Cierra esta sesión SSH y vuelve a entrar (para los"
echo "      permisos de Docker):   exit    y luego re-conecta."
echo "   2) Edita el .env con tus credenciales:   nano .env"
echo "   3) Arranca el monitor:   docker compose up -d --build"
echo "   4) Abre:   http://LA_IP_DEL_SERVIDOR:8080"
echo "============================================================"
