"""ECO-DC local FastAPI application.

Run with:  python -m backend            (serves http://127.0.0.1:8000)
REST handles commands, uploads and history; /ws/live pushes live updates.
The browser never touches the COM port: all serial I/O stays in this process.
"""
from __future__ import annotations

import asyncio
import os
import re
from contextlib import asynccontextmanager
from pathlib import Path
from typing import Any

from fastapi import FastAPI, File, Query, Request, UploadFile, WebSocket, WebSocketDisconnect
from fastapi.exceptions import RequestValidationError
from fastapi.responses import FileResponse, JSONResponse, PlainTextResponse
from pydantic import BaseModel, Field
from starlette.exceptions import HTTPException as StarletteHTTPException

from . import APP_VERSION
from .engine import ROOT, EcoDcEngine, EngineError

LOCAL_ORIGIN = re.compile(r"^https?://(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$")
DEFAULT_DIST = ROOT / "frontend" / "dist"


class ConnectBody(BaseModel):
    port: str = Field(min_length=1, max_length=128)


class ArmBody(BaseModel):
    safety_confirmed: bool = False


class MappingBody(BaseModel):
    mapping: dict[str, str | None]


class PrepareBody(BaseModel):
    fallback_interval_s: float | None = Field(default=None, ge=0.01, le=3600)


def error_response(status: int, code: str, message: str) -> JSONResponse:
    return JSONResponse(status_code=status, content={"error": {"code": code, "message": message}})


def origin_allowed(origin: str | None) -> bool:
    if not origin:
        return True  # same-origin navigation, curl, tests
    if LOCAL_ORIGIN.match(origin):
        return True
    extra = [o.strip() for o in os.environ.get("ECO_DC_ALLOWED_ORIGINS", "").split(",") if o.strip()]
    return origin in extra


def create_app(engine: EcoDcEngine | None = None, dist_dir: Path | str | None = None) -> FastAPI:
    owns_engine = engine is None
    dist = Path(dist_dir) if dist_dir else DEFAULT_DIST

    @asynccontextmanager
    async def lifespan(app: FastAPI):
        if app.state.engine is None:
            app.state.engine = EcoDcEngine()
        try:
            yield
        finally:
            if owns_engine and app.state.engine is not None:
                app.state.engine.shutdown()

    app = FastAPI(title="ECO-DC", version=APP_VERSION, lifespan=lifespan,
                  docs_url="/api/docs", openapi_url="/api/openapi.json", redoc_url=None)
    app.state.engine = engine

    def eng() -> EcoDcEngine:
        if app.state.engine is None:  # TestClient used without lifespan
            app.state.engine = EcoDcEngine()
        return app.state.engine

    # ------------------------------------------------------------ middleware
    @app.middleware("http")
    async def local_only(request: Request, call_next):
        origin = request.headers.get("origin")
        if not origin_allowed(origin):
            # Hardware commands must never be triggered by another website.
            return error_response(403, "origin_not_allowed",
                                  "This backend only accepts requests from the local ECO-DC app.")
        if request.method == "OPTIONS" and origin:
            response = PlainTextResponse("", status_code=204)
        else:
            response = await call_next(request)
        if origin:
            response.headers["Access-Control-Allow-Origin"] = origin
            response.headers["Vary"] = "Origin"
            response.headers["Access-Control-Allow-Methods"] = "GET,POST,PUT,OPTIONS"
            response.headers["Access-Control-Allow-Headers"] = "Content-Type"
        if request.url.path.startswith("/api/"):
            response.headers["Cache-Control"] = "no-store"
        return response

    @app.exception_handler(EngineError)
    async def engine_error(_request: Request, exc: EngineError):
        return error_response(exc.status, exc.code, exc.message)

    @app.exception_handler(RequestValidationError)
    async def validation_error(_request: Request, exc: RequestValidationError):
        parts = []
        for err in exc.errors():
            where = ".".join(str(p) for p in err.get("loc", []) if p != "body")
            parts.append(f"{where}: {err.get('msg')}" if where else str(err.get("msg")))
        return error_response(422, "invalid_request", "; ".join(parts) or "Invalid request.")

    @app.exception_handler(StarletteHTTPException)
    async def http_error(_request: Request, exc: StarletteHTTPException):
        return error_response(exc.status_code, "http_error", str(exc.detail))

    @app.exception_handler(Exception)
    async def unexpected_error(_request: Request, exc: Exception):
        return error_response(500, "internal_error", f"Unexpected backend error: {exc}")

    # ---------------------------------------------------------------- system
    @app.get("/api/health")
    def health():
        e = eng()
        return {"app": "eco-dc", "ok": True, "version": APP_VERSION,
                "models_loaded": e.predictor is not None, "models_error": e.predictor_error}

    @app.get("/api/status")
    def status():
        return eng().status()

    @app.get("/api/system/info")
    def system_info():
        return eng().system_info()

    @app.get("/api/live")
    def live(epoch: int = 0, replay_after: int = Query(0, ge=0), telemetry_after: int = Query(0, ge=0),
             prediction_after: int = Query(0, ge=0), event_after: int = Query(0, ge=0)):
        return eng().live(epoch, replay_after, telemetry_after, prediction_after, event_after)

    # ---------------------------------------------------------------- device
    @app.get("/api/device/ports")
    def ports():
        e = eng()
        return {"ports": e.ports(), "connected_port": e.link.port, "baud": 115200}

    @app.post("/api/device/connect")
    def connect(body: ConnectBody):
        return eng().connect(body.port)

    @app.post("/api/device/disconnect")
    def disconnect():
        return eng().disconnect()

    @app.post("/api/device/arm")
    def arm(body: ArmBody):
        return eng().arm(body.safety_confirmed)

    @app.post("/api/device/disarm")
    def disarm():
        return eng().disarm()

    @app.post("/api/device/clear-recovered-fault")
    def clear_fault():
        return eng().clear_recovered_fault()

    @app.get("/api/device/telemetry")
    def telemetry():
        e = eng()
        with e._lock:
            return e.device_status()

    # -------------------------------------------------------------- workload
    @app.post("/api/workload/upload")
    async def upload(file: UploadFile = File(...)):
        raw = await file.read()
        e = eng()
        e.upload(raw, file.filename or "upload.csv")
        with e._lock:
            return e.workload_status(preview_rows=25)

    @app.get("/api/workload")
    def workload(preview_rows: int = Query(25, ge=0, le=200)):
        e = eng()
        with e._lock:
            return e.workload_status(preview_rows=preview_rows)

    @app.get("/api/workload/mapping")
    def mapping():
        e = eng()
        with e._lock:
            w = e.workload_status()
        return {"auto_mapping": w["auto_mapping"], "mapping": w["mapping"], "features": w["features"],
                "columns": (w["uploaded"] or {}).get("column_names", [])}

    @app.put("/api/workload/mapping")
    def set_mapping(body: MappingBody):
        return eng().set_mapping(body.mapping)

    @app.post("/api/workload/validate")
    def validate():
        return eng().validate()

    @app.post("/api/workload/prepare")
    def prepare(body: PrepareBody | None = None):
        return eng().prepare(body.fallback_interval_s if body else None)

    # ---------------------------------------------------------------- replay
    @app.post("/api/replay/start")
    def replay_start():
        return eng().start()

    @app.post("/api/replay/pause")
    def replay_pause():
        return eng().pause()

    @app.post("/api/replay/reset")
    def replay_reset():
        return eng().reset()

    @app.get("/api/replay/status")
    def replay_status():
        e = eng()
        with e._lock:
            return e.replay_status()

    # -------------------------------------------------------------------- AI
    @app.get("/api/prediction/current")
    def prediction_current():
        e = eng()
        with e._lock:
            return e.prediction_status()

    @app.get("/api/prediction/history")
    def prediction_history(limit: int = Query(500, ge=1, le=5000)):
        return {"predictions": eng().series()["predictions"][-limit:]}

    @app.get("/api/models/status")
    def models_status():
        e = eng()
        with e._lock:
            return e.models_status()

    # ------------------------------------------------------------- analytics
    @app.get("/api/analytics/summary")
    def analytics_summary(
        price_per_kwh: float | None = Query(None, ge=0, le=1000),
        carbon_kg_per_kwh: float | None = Query(None, ge=0, le=10),
        fan_rated_w: float | None = Query(None, ge=0, le=1000),
        baseline_fan_pct: float = Query(100.0, ge=0, le=100),
        from_s: float | None = Query(None, ge=0),
        to_s: float | None = Query(None, ge=0),
    ):
        return eng().analytics_summary(price_per_kwh=price_per_kwh, carbon_kg_per_kwh=carbon_kg_per_kwh,
                                       fan_rated_w=fan_rated_w, baseline_fan_pct=baseline_fan_pct,
                                       from_s=from_s, to_s=to_s)

    @app.get("/api/analytics/series")
    def analytics_series():
        return eng().series()

    # ------------------------------------------------------------------ logs
    @app.get("/api/logs")
    def logs(severity: str | None = Query(None, pattern="^(info|warning|critical)$"),
             category: str | None = Query(None, pattern="^(system|hardware|safety|cooling|prediction|dataset)$"),
             limit: int = Query(500, ge=1, le=2000)):
        e = eng()
        return {"events": e.events.query(severity, category, limit), "stored": len(e.events),
                "capacity": e.events._events.maxlen}

    @app.get("/api/logs/export")
    def logs_export(severity: str | None = Query(None, pattern="^(info|warning|critical)$"),
                    category: str | None = Query(None, pattern="^(system|hardware|safety|cooling|prediction|dataset)$")):
        return PlainTextResponse(
            eng().events.to_csv(severity, category), media_type="text/csv",
            headers={"Content-Disposition": 'attachment; filename="eco-dc-events.csv"'})

    # ------------------------------------------------------------- websocket
    @app.websocket("/ws/live")
    async def ws_live(ws: WebSocket):
        if not origin_allowed(ws.headers.get("origin")):
            await ws.close(code=4403)
            return
        await ws.accept()
        e = eng()
        cursors = {"epoch": 0, "replay": 0, "telemetry": 0, "prediction": 0, "event": 0}
        interval = 0.5

        async def reader():
            nonlocal interval
            while True:
                msg = await ws.receive_json()
                if isinstance(msg, dict) and "interval_ms" in msg:
                    try:
                        interval = min(5.0, max(0.25, float(msg["interval_ms"]) / 1000.0))
                    except (TypeError, ValueError):
                        pass

        task = asyncio.create_task(reader())
        try:
            while not task.done():
                payload = await asyncio.to_thread(
                    e.live, cursors["epoch"], cursors["replay"], cursors["telemetry"],
                    cursors["prediction"], cursors["event"])
                new_epoch = payload["status"]["epoch"]
                if new_epoch != cursors["epoch"]:
                    cursors.update({"epoch": new_epoch, "replay": 0, "telemetry": 0, "prediction": 0})
                for key, name in (("replay", "replay"), ("telemetry", "telemetry"),
                                  ("prediction", "predictions"), ("event", "events")):
                    items = payload["delta"][name]
                    if items:
                        cursors[key] = items[-1]["id"]
                await ws.send_json(payload)
                await asyncio.sleep(interval)
        except (WebSocketDisconnect, RuntimeError):
            pass
        finally:
            task.cancel()

    # -------------------------------------------------------------- frontend
    @app.api_route("/api/{rest:path}", methods=["GET", "POST", "PUT", "DELETE", "PATCH"])
    def api_not_found(rest: str):
        return error_response(404, "not_found", f"No API endpoint at /api/{rest}.")

    @app.get("/{path:path}")
    def frontend(path: str):
        index = dist / "index.html"
        if not index.is_file():
            return PlainTextResponse(
                "ECO-DC backend is running, but the frontend has not been built yet.\n"
                "Run setup_windows.bat (or: cd frontend && npm install && npm run build).\n"
                "API documentation: /api/docs\n", status_code=503)
        if path:
            candidate = (dist / path).resolve()
            if candidate.is_file() and dist.resolve() in candidate.parents:
                return FileResponse(candidate)
        # Client-side routes (/cooling, /logs, ...) all load the single-page app.
        return FileResponse(index, headers={"Cache-Control": "no-cache"})

    return app


app = create_app()
