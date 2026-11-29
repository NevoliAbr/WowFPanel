"""
Servicio de prediccion (IA) para el monitor de subastas de WoW: Forever.

Lee la misma base SQLite (volumen ./data) y, por cada item con historial
suficiente, calcula:
  - pronostico del precio mediano del proximo periodo,
  - tendencia (% por dia) y volatilidad,
  - mejor hora para vender,
  - accion sugerida (COMPRAR / VENDER / ESPERAR / ESTABLE),
  - confianza (0..1).

Escribe todo en la tabla `predictions`. El reporte de Node la lee y la muestra.

Modelos (se eligen segun cuanta historia haya):
  - >=24 puntos: Gradient Boosting sobre rezagos + hora (ML).
  - >=3 puntos : tendencia lineal (minimos cuadrados).
  - <3 puntos  : se omite (sin datos suficientes).
"""
import os
import sys
import time
import math
import sqlite3
from datetime import datetime, timezone, timedelta

import numpy as np
import pandas as pd

DB_PATH = os.environ.get("DB_PATH", "/app/data/auctions.db")
FACCION = os.environ.get("FACCION", "horde").lower()
MIN_POINTS = 3
ML_POINTS = 24          # a partir de aqui se usa el modelo ML
POINTS_PER_DAY = 24     # snapshots por dia (1 por hora)


def log(msg: str) -> None:
    print(f"{datetime.now(timezone.utc).isoformat()} [PRED] {msg}", flush=True)


def connect() -> sqlite3.Connection:
    con = sqlite3.connect(DB_PATH, timeout=15)
    con.execute("PRAGMA busy_timeout=8000")
    con.execute("PRAGMA journal_mode=WAL")
    return con


def ensure_table(con: sqlite3.Connection) -> None:
    con.execute(
        """
        CREATE TABLE IF NOT EXISTS predictions(
            item_id       INTEGER PRIMARY KEY,
            generated_at  TEXT,
            faccion       TEXT,
            n_points      INTEGER,
            last_median   INTEGER,
            pred_median   INTEGER,
            trend_pct_day REAL,
            volatility    REAL,
            best_hour     TEXT,
            action        TEXT,
            confidence    REAL,
            model         TEXT,
            anomaly       TEXT,
            anomaly_score REAL
        )
        """
    )
    for col in ("anomaly TEXT", "anomaly_score REAL"):
        try:
            con.execute(f"ALTER TABLE predictions ADD COLUMN {col}")
        except Exception:
            pass
    con.commit()


def load(con: sqlite3.Connection) -> pd.DataFrame:
    df = pd.read_sql_query(
        """
        SELECT item_id, snapshot_hour, min_unit, median_unit, quantity_total, listings
        FROM snapshots
        WHERE faccion = ?
        """,
        con,
        params=[FACCION],
    )
    return df


def best_hour(group: pd.DataFrame) -> str:
    g = group.dropna(subset=["median_unit"])
    g = g[g["median_unit"] > 0]
    if g.empty:
        return "--"
    g = g.copy()
    g["hod"] = g["snapshot_hour"].str.slice(11, 13)
    means = g.groupby("hod")["median_unit"].mean()
    if means.empty:
        return "--"
    return str(means.idxmax())


def ml_forecast(y: np.ndarray, hours: np.ndarray):
    """Gradient Boosting sobre rezagos + hora. Devuelve (pred, conf, modelo)."""
    try:
        from sklearn.ensemble import HistGradientBoostingRegressor

        lags = 3
        rows = []
        targets = []
        for i in range(lags, len(y)):
            feat = list(y[i - lags:i])  # y[i-3], y[i-2], y[i-1]
            feat.append(float(np.mean(y[max(0, i - 6):i])))  # media movil 6
            feat.append(float(hours[i]))                     # hora del dia
            rows.append(feat)
            targets.append(y[i])
        X = np.array(rows, dtype=float)
        t = np.array(targets, dtype=float)
        model = HistGradientBoostingRegressor(max_depth=3, max_iter=150, learning_rate=0.08)
        model.fit(X, t)
        # score en entrenamiento como proxy de confianza
        score = max(0.0, min(1.0, model.score(X, t)))
        last_feat = list(y[-lags:]) + [float(np.mean(y[-6:])), float((hours[-1] + 1) % 24)]
        pred = float(model.predict(np.array([last_feat]))[0])
        return max(0.0, pred), 0.5 + 0.5 * score, "ml-gboost"
    except Exception as e:  # noqa
        log(f"ML fallo, uso tendencia lineal: {e}")
        return None


def linear_forecast(y: np.ndarray):
    x = np.arange(len(y), dtype=float)
    slope, intercept = np.polyfit(x, y, 1)
    pred = max(0.0, slope * len(y) + intercept)
    # R^2 como confianza
    yhat = slope * x + intercept
    ss_res = float(np.sum((y - yhat) ** 2))
    ss_tot = float(np.sum((y - y.mean()) ** 2)) or 1.0
    r2 = max(0.0, 1.0 - ss_res / ss_tot)
    conf = min(1.0, len(y) / POINTS_PER_DAY) * (0.4 + 0.6 * r2)
    return pred, slope, conf


def decide_action(last_min, last_median, pred, trend_pct_day) -> str:
    if last_min is not None and last_min > 0 and pred > 0 and last_min < pred * 0.7:
        return "COMPRAR (chollo)"
    if trend_pct_day > 8:
        return "ESPERAR (va a subir)"
    if trend_pct_day < -8:
        return "VENDER (va a bajar)"
    return "ESTABLE"


def run_once() -> None:
    con = connect()
    ensure_table(con)
    df = load(con)
    if df.empty:
        log("Sin datos de snapshots todavia.")
        con.close()
        return

    now = datetime.now(timezone.utc).isoformat()
    rows = []
    for item_id, g in df.groupby("item_id"):
        g = g.sort_values("snapshot_hour")
        med = g["median_unit"].astype(float)
        med = med[(med.notna()) & (med > 0)]
        n = len(med)
        if n < MIN_POINTS:
            continue
        y = med.values
        hours = g.loc[med.index, "snapshot_hour"].str.slice(11, 13).astype(int).values

        last = float(y[-1])
        pred_raw, slope, conf = linear_forecast(y)
        model = "tendencia-lineal"
        if n >= ML_POINTS:
            r = ml_forecast(y, hours)
            if r is not None:
                pred_raw, conf, model = r

        # Amortiguar el pronostico con la confianza: con pocos datos, pred ~ ultimo valor.
        w = max(0.0, min(1.0, conf))
        pred = last + (pred_raw - last) * w
        # Limites de cordura para no colapsar a 0 ni dispararse.
        pred = max(last * 0.3, min(last * 3.0, pred))
        pred = max(0.0, pred)

        mean = float(y.mean()) or 1.0
        vol = float(y.std()) / mean
        # Cambio esperado al proximo periodo (%), acotado para que sea legible.
        change_pct = 0.0 if last <= 0 else (pred - last) / last * 100.0
        change_pct = max(-80.0, min(80.0, change_pct))

        last_median = int(last)
        last_min_series = g["min_unit"].dropna()
        last_min = int(last_min_series.values[-1]) if len(last_min_series) else None
        action = decide_action(last_min, last_median, pred, change_pct)
        bh = best_hour(g)

        # --- Deteccion de anomalias (robusta: mediana + MAD) ---
        anomaly, anomaly_score = "", 0.0
        center = float(np.median(y))
        mad = float(np.median(np.abs(y - center)))
        spread = 1.4826 * mad
        z = (last - center) / spread if spread > 0 else 0.0
        if n >= 4 and last_min is not None and center > 0 and last_min < center * 0.55:
            anomaly = "CHOLLO (infravalorado)"
            anomaly_score = round((center - last_min) / center * 100.0, 1)  # % bajo la mediana
        elif z <= -2.0:
            anomaly = "BAJO (buen momento para comprar)"
            anomaly_score = round(abs(z) * 10.0, 1)
        elif z >= 2.0:
            anomaly = "PICO (buen momento para vender)"
            anomaly_score = round(z * 10.0, 1)

        rows.append(
            (
                int(item_id), now, FACCION, int(n), last_median, int(pred),
                round(change_pct, 2), round(vol, 4), bh, action,
                round(float(conf), 3), model, anomaly, float(anomaly_score),
            )
        )

    if rows:
        con.executemany(
            """
            INSERT INTO predictions
              (item_id, generated_at, faccion, n_points, last_median, pred_median,
               trend_pct_day, volatility, best_hour, action, confidence, model,
               anomaly, anomaly_score)
            VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)
            ON CONFLICT(item_id) DO UPDATE SET
              generated_at=excluded.generated_at, faccion=excluded.faccion,
              n_points=excluded.n_points, last_median=excluded.last_median,
              pred_median=excluded.pred_median, trend_pct_day=excluded.trend_pct_day,
              volatility=excluded.volatility, best_hour=excluded.best_hour,
              action=excluded.action, confidence=excluded.confidence, model=excluded.model,
              anomaly=excluded.anomaly, anomaly_score=excluded.anomaly_score
            """,
            rows,
        )
        con.commit()
    ml = sum(1 for r in rows if r[11] == "ml-gboost")
    anom = sum(1 for r in rows if r[12])
    log(f"Predicciones generadas: {len(rows)} items (ML={ml}, lineal={len(rows)-ml}, anomalias={anom}).")
    con.close()


def seconds_to_next_run() -> float:
    now = datetime.now(timezone.utc)
    nxt = now.replace(minute=10, second=0, microsecond=0)
    if nxt <= now:
        nxt += timedelta(hours=1)
    return (nxt - now).total_seconds()


if __name__ == "__main__":
    once = "once" in sys.argv or os.environ.get("RUN_ONCE") == "1"
    log(f"Predictor iniciado. DB={DB_PATH} faccion={FACCION} once={once}")
    try:
        run_once()
    except Exception as e:  # noqa
        log(f"Error en la corrida inicial: {e}")
    if once:
        sys.exit(0)
    while True:
        wait = seconds_to_next_run()
        log(f"Proxima prediccion en {int(wait/60)} min.")
        time.sleep(wait)
        try:
            run_once()
        except Exception as e:  # noqa
            log(f"Error en corrida programada: {e}")
