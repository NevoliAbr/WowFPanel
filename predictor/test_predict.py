"""Pruebas unitarias del predictor (stdlib unittest, sin dependencias extra).

Ejecutar dentro del contenedor del predictor:
    python -m unittest test_predict -v

Importa predict.py (seguro: tiene guard `if __name__ == "__main__"`).
"""
import sqlite3
import unittest

import predict as P


class TestNextHourStr(unittest.TestCase):
    def test_suma_una_hora(self):
        self.assertEqual(P.next_hour_str("2026-11-29T14"), "2026-11-29T15")

    def test_cruza_medianoche(self):
        self.assertEqual(P.next_hour_str("2026-11-29T23"), "2026-11-30T00")

    def test_ignora_sufijo(self):
        self.assertEqual(P.next_hour_str("2026-11-29T14:59:00Z"), "2026-11-29T15")


class TestFinalizePred(unittest.TestCase):
    def test_conf_cero_devuelve_el_ultimo(self):
        # Sin confianza, la predicción se amortigua hasta el último valor.
        self.assertAlmostEqual(P.finalize_pred(100, 999, 0.0), 100)

    def test_conf_total_respeta_el_pronostico(self):
        self.assertAlmostEqual(P.finalize_pred(100, 150, 1.0), 150)

    def test_media_con_media_confianza(self):
        self.assertAlmostEqual(P.finalize_pred(100, 200, 0.5), 150)

    def test_acota_por_arriba_a_3x(self):
        self.assertAlmostEqual(P.finalize_pred(100, 500, 1.0), 300)

    def test_acota_por_abajo_a_030x(self):
        self.assertAlmostEqual(P.finalize_pred(100, 10, 1.0), 30)

    def test_confianza_fuera_de_rango_se_recorta(self):
        self.assertAlmostEqual(P.finalize_pred(100, 150, 2.0), 150)   # w->1
        self.assertAlmostEqual(P.finalize_pred(100, 150, -1.0), 100)  # w->0

    def test_nunca_negativo(self):
        self.assertGreaterEqual(P.finalize_pred(0, -50, 1.0), 0.0)


class TestChooseModel(unittest.TestCase):
    def _cands(self):
        return [("tendencia-lineal", 10.0, 0.5), ("ml-gboost", 12.0, 0.8)]

    def test_elige_el_de_menor_mape_con_evidencia(self):
        hist = {(42, "ml-gboost"): (15.0, 5), (42, "tendencia-lineal"): (9.0, 5)}
        m, pred, conf = P.choose_model(42, self._cands(), hist)
        self.assertEqual(m, "tendencia-lineal")
        self.assertEqual(pred, 10.0)

    def test_ignora_modelos_con_pocas_muestras(self):
        # lineal tiene mejor MAPE pero solo 2 muestras (<3) -> no cuenta.
        hist = {(42, "ml-gboost"): (15.0, 5), (42, "tendencia-lineal"): (9.0, 2)}
        m, _, _ = P.choose_model(42, self._cands(), hist)
        self.assertEqual(m, "ml-gboost")

    def test_sin_evidencia_usa_ml_gboost(self):
        m, _, _ = P.choose_model(42, self._cands(), {})
        self.assertEqual(m, "ml-gboost")

    def test_sin_evidencia_y_sin_ml_usa_el_primero(self):
        cands = [("tendencia-lineal", 10.0, 0.5)]
        m, _, _ = P.choose_model(42, cands, {})
        self.assertEqual(m, "tendencia-lineal")


class TestDecideAction(unittest.TestCase):
    def test_chollo_cuando_minimo_muy_por_debajo(self):
        self.assertEqual(P.decide_action(5, 10, 10, 0), "COMPRAR (chollo)")

    def test_esperar_si_sube_fuerte(self):
        self.assertEqual(P.decide_action(None, 10, 10, 9), "ESPERAR (va a subir)")

    def test_vender_si_baja_fuerte(self):
        self.assertEqual(P.decide_action(None, 10, 10, -9), "VENDER (va a bajar)")

    def test_estable_en_rango(self):
        self.assertEqual(P.decide_action(9, 10, 10, 0), "ESTABLE")


class TestScorePending(unittest.TestCase):
    def _db(self):
        con = sqlite3.connect(":memory:")
        con.execute(
            """CREATE TABLE predictions_log (
                 id INTEGER PRIMARY KEY, item_id INTEGER, target_hour TEXT,
                 model TEXT, pred_median REAL, actual_median INTEGER,
                 abs_error REAL, pct_error REAL, scored_at TEXT)"""
        )
        return con

    def test_califica_solo_las_que_ya_tienen_precio_real(self):
        con = self._db()
        con.executemany(
            "INSERT INTO predictions_log (id,item_id,target_hour,model,pred_median) VALUES (?,?,?,?,?)",
            [
                (1, 42, "2026-11-29T15", "ml-gboost", 100.0),   # se califica
                (2, 99, "2026-11-29T15", "ml-gboost", 50.0),    # sin precio real -> no
                (3, 42, "2026-11-29T16", "ml-gboost", 100.0),   # hora futura -> no
            ],
        )
        con.commit()
        actual = {(42, "2026-11-29T15"): 120}
        n = P.score_pending(con, actual)
        self.assertEqual(n, 1)
        row = con.execute(
            "SELECT actual_median, abs_error, pct_error FROM predictions_log WHERE id=1"
        ).fetchone()
        self.assertEqual(row[0], 120)
        self.assertAlmostEqual(row[1], 20.0)
        self.assertAlmostEqual(row[2], round(20 / 120 * 100, 2))  # 16.67
        # Las otras siguen sin calificar.
        pend = con.execute(
            "SELECT COUNT(*) FROM predictions_log WHERE actual_median IS NULL"
        ).fetchone()[0]
        self.assertEqual(pend, 2)

    def test_descarta_precio_real_no_positivo(self):
        con = self._db()
        con.execute(
            "INSERT INTO predictions_log (id,item_id,target_hour,model,pred_median) VALUES (1,7,'2026-11-29T15','ml-gboost',10.0)"
        )
        con.commit()
        self.assertEqual(P.score_pending(con, {(7, "2026-11-29T15"): 0}), 0)


class TestModelAccuracySQL(unittest.TestCase):
    """Valida la MISMA consulta de MAPE que usa getModelAccuracy() en db.ts
    (mismo motor SQLite), para que la tarjeta del panel calcule bien."""

    QUERY = (
        "SELECT model, COUNT(*) AS n, ROUND(AVG(pct_error),1) AS mape, "
        "ROUND(100.0*AVG(CASE WHEN pct_error<=10 THEN 1 ELSE 0 END),0) AS within10 "
        "FROM predictions_log WHERE actual_median IS NOT NULL AND target_hour >= ? "
        "GROUP BY model ORDER BY mape ASC"
    )

    def test_agrega_mape_y_aciertos_por_modelo(self):
        con = sqlite3.connect(":memory:")
        con.execute(
            "CREATE TABLE predictions_log (model TEXT, target_hour TEXT, actual_median INTEGER, pct_error REAL)"
        )
        con.executemany(
            "INSERT INTO predictions_log (model,target_hour,actual_median,pct_error) VALUES (?,?,?,?)",
            [
                ("ml-gboost", "2026-11-29T10", 100, 5.0),    # acierto <=10
                ("ml-gboost", "2026-11-29T11", 100, 15.0),
                ("tendencia-lineal", "2026-11-29T10", 100, 20.0),
                ("tendencia-lineal", "2026-11-29T11", 100, 40.0),
                ("ml-gboost", "2020-01-01T00", 100, 999.0),  # fuera de rango de fecha
                ("ml-gboost", "2026-11-29T12", None, None),  # sin calificar -> excluida
            ],
        )
        con.commit()
        rows = con.execute(self.QUERY, ("2026-11-29",)).fetchall()
        by = {r[0]: r for r in rows}
        # ml-gboost: n=2, mape=(5+15)/2=10.0, aciertos=1/2=50%
        self.assertEqual(by["ml-gboost"][1], 2)
        self.assertAlmostEqual(by["ml-gboost"][2], 10.0)
        self.assertAlmostEqual(by["ml-gboost"][3], 50.0)
        # lineal: n=2, mape=30.0, aciertos=0%
        self.assertEqual(by["tendencia-lineal"][1], 2)
        self.assertAlmostEqual(by["tendencia-lineal"][2], 30.0)
        self.assertAlmostEqual(by["tendencia-lineal"][3], 0.0)
        # Orden: menor MAPE primero.
        self.assertEqual(rows[0][0], "ml-gboost")


if __name__ == "__main__":
    unittest.main(verbosity=2)
