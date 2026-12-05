"""
Servicio de prediccion (IA) para el monitor de subastas de WoW: Forever.

Lee la misma base SQLite (volumen ./data) y, por cada item con historial
suficiente, calcula:
  - pronostico del precio mediano del proximo periodo,
  - tendencia (% por dia) y volatilidad,
  - mejor hora para vender,
  - accion sugerida (COMPRAR / VENDER / ESPERAR / ESTABLE),
  - confianza (0..1).

Escribe el estado actual en la tabla `predictions` (una fila por item, se
sobrescribe). Ademas guarda CADA prediccion en `predictions_log` (historico
append-only) y, cuando llega el precio real, la califica para medir el acierto.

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
# Baseline de persistencia ("la proxima hora vale igual que ahora"): en un mercado
# pegajoso es dificilisimo de ganar y suele ser lo mas acertado. Lo metemos como
# tercer candidato y dejamos que el auto-ajuste por item lo elija cuando acierta mas.
PERSIST_CONF = float(os.environ.get("PERSIST_CONF", "0.5"))
# Tope de cambio por hora: una prediccion a 1h no deberia saltar mas que esto (realista).
MAX_HOURLY_CHANGE = float(os.environ.get("MAX_HOURLY_CHANGE", "0.5"))  # ±50%


def log(msg: str) -> None:
    print(f"{datetime.now(timezone.utc).isoformat()} [PRED] {msg}", flush=True)


def connect() -> sqlite3.Connection:
    con = sqlite3.connect(DB_PATH, timeout=15)
    con.execute("PRAGMA busy_timeout=8000")
    con.execute("PRAGMA journal_mode=DELETE")  # igual que ah-monitor: sin WAL/-shm sobre el mount de Windows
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
    for col in ("anomaly TEXT", "anomaly_score REAL",
                "supply TEXT", "sell_through REAL",
                "stock_delta INTEGER", "stale_hours INTEGER"):
        try:
            con.execute(f"ALTER TABLE predictions ADD COLUMN {col}")
        except Exception:
            pass
    con.commit()


def ensure_log_table(con: sqlite3.Connection) -> None:
    """Historico append-only: cada prediccion queda guardada para compararla
    luego con el precio real y medir que tan bien acierta cada modelo."""
    con.execute(
        """
        CREATE TABLE IF NOT EXISTS predictions_log(
            id            INTEGER PRIMARY KEY AUTOINCREMENT,
            item_id       INTEGER,
            generated_at  TEXT,
            base_hour     TEXT,
            target_hour   TEXT,
            faccion       TEXT,
            model         TEXT,
            confidence    REAL,
            last_median   INTEGER,
            pred_median   INTEGER,
            actual_median INTEGER,
            abs_error     REAL,
            pct_error     REAL,
            scored_at     TEXT,
            UNIQUE(item_id, target_hour, model)
        )
        """
    )
    con.execute(
        "CREATE INDEX IF NOT EXISTS idx_predlog_pending "
        "ON predictions_log(actual_median, target_hour)"
    )
    con.execute(
        "CREATE INDEX IF NOT EXISTS idx_predlog_item "
        "ON predictions_log(item_id, model)"
    )
    con.commit()


def next_hour_str(hour_str: str) -> str:
    """'2026-11-29T14' -> '2026-11-29T15' (se predice la hora siguiente)."""
    dt = datetime.strptime(hour_str[:13], "%Y-%m-%dT%H").replace(tzinfo=timezone.utc)
    return (dt + timedelta(hours=1)).strftime("%Y-%m-%dT%H")


def score_pending(con: sqlite3.Connection, actual: dict) -> int:
    """Rellena el precio real de las predicciones cuya hora objetivo ya llego
    y calcula el error. Devuelve cuantas califico."""
    cur = con.execute(
        "SELECT id, item_id, target_hour, pred_median "
        "FROM predictions_log WHERE actual_median IS NULL"
    )
    now = datetime.now(timezone.utc).isoformat()
    updates = []
    for id_, item_id, target_hour, pred in cur.fetchall():
        real = actual.get((int(item_id), str(target_hour)[:13]))
        if real is None or real <= 0:
            continue
        err = abs(real - pred)
        pct = round(err / real * 100.0, 2)
        updates.append((int(real), round(err, 2), pct, now, id_))
    if updates:
        con.executemany(
            "UPDATE predictions_log SET actual_median=?, abs_error=?, "
            "pct_error=?, scored_at=? WHERE id=?",
            updates,
        )
        con.commit()
    return len(updates)


def accuracy_summary(con: sqlite3.Connection) -> None:
    """Deja en el log el MAPE (error % medio) por modelo, para comparar."""
    rows = con.execute(
        "SELECT model, COUNT(*), AVG(pct_error) "
        "FROM predictions_log WHERE actual_median IS NOT NULL GROUP BY model"
    ).fetchall()
    for model, cnt, mape in rows:
        log(f"Precision {model}: n={cnt} MAPE={(mape or 0):.1f}%")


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


def ml_forecast(y: np.ndarray, hours: np.ndarray, qty: np.ndarray = None):
    """Gradient Boosting sobre rezagos de precio + hora + OFERTA (stock). Añadir el
    stock deja que el modelo aprenda que cuando el stock crece y nada sale (sobreoferta)
    el precio no sube. Devuelve (pred, conf, modelo)."""
    try:
        from sklearn.ensemble import HistGradientBoostingRegressor

        lags = 3
        rows = []
        targets = []
        for i in range(lags, len(y)):
            feat = list(y[i - lags:i])  # y[i-3], y[i-2], y[i-1]
            feat.append(float(np.mean(y[max(0, i - 6):i])))  # media movil 6 (precio)
            feat.append(float(hours[i]))                     # hora del dia
            if qty is not None:
                feat.append(float(qty[i - 1]))                               # stock ultima hora
                feat.append(float(qty[i - 1] - qty[i - 2]) if i >= 2 else 0.0)  # cambio de stock (oferta)
                feat.append(float(np.mean(qty[max(0, i - 6):i])))            # stock medio reciente
            rows.append(feat)
            targets.append(y[i])
        X = np.array(rows, dtype=float)
        t = np.array(targets, dtype=float)
        model = HistGradientBoostingRegressor(max_depth=3, max_iter=150, learning_rate=0.08)
        model.fit(X, t)
        # score en entrenamiento como proxy de confianza
        score = max(0.0, min(1.0, model.score(X, t)))
        last_feat = list(y[-lags:]) + [float(np.mean(y[-6:])), float((hours[-1] + 1) % 24)]
        if qty is not None:
            last_feat += [
                float(qty[-1]),
                float(qty[-1] - qty[-2]) if len(qty) >= 2 else 0.0,
                float(np.mean(qty[-6:])),
            ]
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


def finalize_pred(last: float, pred_raw: float, conf: float) -> float:
    """Amortigua el pronostico con la confianza (con poca confianza ~ ultimo valor)
    y acota el cambio a ±MAX_HOURLY_CHANGE para que una prediccion a 1h no se dispare."""
    w = max(0.0, min(1.0, conf))
    pred = last + (pred_raw - last) * w          # amortigua hacia el precio actual
    lo = last * (1.0 - MAX_HOURLY_CHANGE)
    hi = last * (1.0 + MAX_HOURLY_CHANGE)
    pred = max(lo, min(hi, pred))                # tope de cambio por hora
    return max(0.0, pred)


def choose_model(item_id: int, cands: list, mape_hist: dict, min_scored: int = 3):
    """Elige el candidato (model, pred, conf) con MENOR MAPE historico para este item.
    Solo compara modelos con >=min_scored predicciones ya calificadas; si todavia no
    hay evidencia, usa ml-gboost cuando existe (el comportamiento de antes). Asi el
    sistema se 'reajusta solo' por item a medida que acumula aciertos reales."""
    usable = []
    for (m, _p, _c) in cands:
        v = mape_hist.get((item_id, m))
        if v and v[1] >= min_scored and v[0] is not None:
            usable.append((m, v[0]))
    if usable:
        bestm = min(usable, key=lambda t: t[1])[0]
    else:
        names = [c[0] for c in cands]
        # Sin evidencia: la persistencia es el baseline mas seguro (empiricamente gana
        # al ML en ~86% de los casos dentro del 10%). Si no esta, caemos al ML.
        if "persistencia" in names:
            bestm = "persistencia"
        elif "ml-gboost" in names:
            bestm = "ml-gboost"
        else:
            bestm = cands[0][0]
    for c in cands:
        if c[0] == bestm:
            return c
    return cands[-1]


def run_once() -> None:
    con = connect()
    ensure_table(con)
    ensure_log_table(con)
    df = load(con)
    if df.empty:
        log("Sin datos de snapshots todavia.")
        con.close()
        return

    # Mapa (item, hora) -> precio real, para calificar predicciones pasadas.
    actual = {}
    for r in df[["item_id", "snapshot_hour", "median_unit"]].itertuples(index=False):
        m = r.median_unit
        if m is not None and m == m and m > 0:   # m==m descarta NaN
            actual[(int(r.item_id), str(r.snapshot_hour)[:13])] = float(m)
    scored = score_pending(con, actual)

    # Poda: no dejar crecer el historico sin limite (se guarda 1 fila por modelo/hora).
    prune_cut = (datetime.now(timezone.utc) - timedelta(days=30)).strftime("%Y-%m-%dT%H")
    con.execute("DELETE FROM predictions_log WHERE target_hour < ?", (prune_cut,))
    con.commit()

    # MAPE historico por (item, modelo) en los ultimos 10 dias, para elegir el mejor.
    cutoff = (datetime.now(timezone.utc) - timedelta(days=10)).strftime("%Y-%m-%dT%H")
    mape_hist = {}
    for iid, mdl, mp, cnt in con.execute(
        "SELECT item_id, model, AVG(pct_error), COUNT(*) FROM predictions_log "
        "WHERE actual_median IS NOT NULL AND target_hour >= ? GROUP BY item_id, model",
        (cutoff,),
    ):
        mape_hist[(int(iid), mdl)] = (mp, cnt)

    # Sembrar el MAPE de "persistencia" desde los datos YA calificados: cada fila guarda
    # last_median (precio base) y actual_median (real), asi que el error de "no cambiar"
    # se puede calcular sin esperar a acumular predicciones propias. Dedupe por hora
    # porque last/actual se repiten entre modelos. Asi la persistencia compite desde el
    # primer ciclo y gana en los items donde de verdad acierta mas.
    for iid, mp, cnt in con.execute(
        "SELECT item_id, AVG(perr), COUNT(*) FROM ("
        "  SELECT item_id, target_hour,"
        "         ABS(last_median - actual_median) * 100.0 / actual_median AS perr"
        "    FROM predictions_log"
        "   WHERE actual_median IS NOT NULL AND actual_median > 0"
        "     AND last_median IS NOT NULL AND target_hour >= ?"
        "   GROUP BY item_id, target_hour"
        ") GROUP BY item_id",
        (cutoff,),
    ):
        key = (int(iid), "persistencia")
        if key not in mape_hist:   # no pisar el historico real si ya se acumulo
            mape_hist[key] = (mp, cnt)

    now = datetime.now(timezone.utc).isoformat()
    rows = []
    log_rows = []
    chosen = {}
    for item_id, g in df.groupby("item_id"):
        g = g.sort_values("snapshot_hour")
        med = g["median_unit"].astype(float)
        med = med[(med.notna()) & (med > 0)]
        n = len(med)
        if n < MIN_POINTS:
            continue
        y = med.values
        hours = g.loc[med.index, "snapshot_hour"].str.slice(11, 13).astype(int).values
        qser = g.loc[med.index, "quantity_total"].astype(float).values
        base_hour = str(g.loc[med.index, "snapshot_hour"].values[-1])[:13]
        target_hour = next_hour_str(base_hour)

        last = float(y[-1])
        # Candidatos: persistencia (baseline), tendencia lineal, y ML si hay >=24 puntos.
        cands = []  # (model, pred_final, conf)
        cands.append(("persistencia", last, PERSIST_CONF))  # proxima hora = precio actual
        pred_lin, _slope, conf_lin = linear_forecast(y)
        cands.append(("tendencia-lineal", finalize_pred(last, pred_lin, conf_lin), conf_lin))
        if n >= ML_POINTS:
            r = ml_forecast(y, hours, qser)
            if r is not None:
                pred_ml, conf_ml, _ = r
                cands.append(("ml-gboost", finalize_pred(last, pred_ml, conf_ml), conf_ml))

        # Modelo activo = el de menor MAPE historico para este item (si hay evidencia).
        model, pred, conf = choose_model(int(item_id), cands, mape_hist)
        chosen[model] = chosen.get(model, 0) + 1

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

        # --- Señal de OFERTA / liquidez (sobreoferta) ---
        # Solo tenemos el agregado por hora, asi que medimos el NETO: cuanto crece el
        # stock y cuanto SALE (bajadas de stock = piso de lo vendido). Un item cuyo stock
        # crece y del que casi nada sale durante horas = "vale X pero no se vende".
        qn = qser
        stock_now = int(qn[-1]) if len(qn) else 0
        stock_delta = int(qn[-1] - qn[-2]) if len(qn) >= 2 else 0
        W = min(6, len(qn))
        avg_stock = float(qn[-W:].mean()) if W > 0 else 0.0
        avg_stock = avg_stock if avg_stock > 0 else 1.0
        # salida observada (piso): suma de bajadas de stock en la ventana
        outflow = float(sum(max(0.0, qn[k - 1] - qn[k]) for k in range(len(qn) - W + 1, len(qn)))) if len(qn) >= 2 else 0.0
        sell_through = round(outflow / avg_stock, 3)  # rotacion: fraccion del stock que sale/hora-ventana
        stock_growth = float(qn[-1] - qn[-W]) if W > 0 else 0.0
        # horas recientes seguidas en que el stock NO bajo (listado que no se mueve)
        stale_hours = 0
        for k in range(len(qn) - 1, 0, -1):
            if qn[k] >= qn[k - 1]:
                stale_hours += 1
            else:
                break
        oversupply = (n >= 4 and stock_growth > 0 and sell_through < 0.05 and stale_hours >= 3)
        liquido = (n >= 4 and sell_through >= 0.25)
        supply = "SOBREOFERTA" if oversupply else ("LIQUIDO" if liquido else "")
        # La sobreoferta es accionable: si no es un chollo claro de compra, avisamos que
        # aunque el precio parezca bueno, no se esta vendiendo.
        if oversupply and not action.startswith("COMPRAR"):
            action = "SOBREOFERTA · se vende poco"

        rows.append(
            (
                int(item_id), now, FACCION, int(n), last_median, int(pred),
                round(change_pct, 2), round(vol, 4), bh, action,
                round(float(conf), 3), model, anomaly, float(anomaly_score),
                supply, sell_through, stock_delta, stale_hours,
            )
        )
        # Registrar TODOS los candidatos: asi cada modelo acumula su propio error
        # y se puede comparar cual acierta mas (base del auto-ajuste).
        for cm, cpred, cconf in cands:
            log_rows.append(
                (
                    int(item_id), now, base_hour, target_hour, FACCION, cm,
                    round(float(cconf), 3), last_median, int(cpred),
                )
            )

    if rows:
        con.executemany(
            """
            INSERT INTO predictions
              (item_id, generated_at, faccion, n_points, last_median, pred_median,
               trend_pct_day, volatility, best_hour, action, confidence, model,
               anomaly, anomaly_score,
               supply, sell_through, stock_delta, stale_hours)
            VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)
            ON CONFLICT(item_id) DO UPDATE SET
              generated_at=excluded.generated_at, faccion=excluded.faccion,
              n_points=excluded.n_points, last_median=excluded.last_median,
              pred_median=excluded.pred_median, trend_pct_day=excluded.trend_pct_day,
              volatility=excluded.volatility, best_hour=excluded.best_hour,
              action=excluded.action, confidence=excluded.confidence, model=excluded.model,
              anomaly=excluded.anomaly, anomaly_score=excluded.anomaly_score,
              supply=excluded.supply, sell_through=excluded.sell_through,
              stock_delta=excluded.stock_delta, stale_hours=excluded.stale_hours
            """,
            rows,
        )
        con.commit()
    if log_rows:
        con.executemany(
            """
            INSERT OR IGNORE INTO predictions_log
              (item_id, generated_at, base_hour, target_hour, faccion, model,
               confidence, last_median, pred_median)
            VALUES (?,?,?,?,?,?,?,?,?)
            """,
            log_rows,
        )
        con.commit()
    ml = sum(1 for r in rows if r[11] == "ml-gboost")
    anom = sum(1 for r in rows if r[12])
    log(f"Predicciones generadas: {len(rows)} items (ML={ml}, lineal={len(rows)-ml}, anomalias={anom}).")
    if chosen:
        log("Modelo activo por item: " + ", ".join(f"{k}={v}" for k, v in chosen.items()))
    if scored:
        log(f"Calificadas {scored} predicciones pasadas con su precio real.")
    accuracy_summary(con)
    # Modo DELETE (sin WAL): no hay -wal/-shm que consolidar. El commit ya dejo
    # todo en el archivo; solo cerramos la conexion.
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
