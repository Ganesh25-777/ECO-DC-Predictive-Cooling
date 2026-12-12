"""Bounded in-memory event log for the ECO-DC local backend."""
from __future__ import annotations

import csv
import io
import threading
from collections import deque
from datetime import datetime, timezone
from typing import Any

SEVERITIES = ("info", "warning", "critical")
CATEGORIES = ("system", "hardware", "safety", "cooling", "prediction", "dataset")
MAX_EVENTS = 2000


class EventLog:
    """Thread-safe ring buffer. Old events are discarded; storage never grows unbounded."""

    def __init__(self, maxlen: int = MAX_EVENTS):
        self._events: deque[dict[str, Any]] = deque(maxlen=maxlen)
        self._lock = threading.Lock()
        self._next_id = 1

    def add(self, category: str, severity: str, description: str, source: str,
            status: str = "logged") -> dict[str, Any]:
        if severity not in SEVERITIES:
            severity = "info"
        if category not in CATEGORIES:
            category = "system"
        with self._lock:
            event = {
                "id": self._next_id,
                "timestamp": datetime.now(timezone.utc).isoformat(timespec="milliseconds"),
                "category": category,
                "severity": severity,
                "description": str(description),
                "source": str(source),
                "status": str(status),
            }
            self._next_id += 1
            self._events.append(event)
            return event

    def after(self, cursor: int) -> list[dict[str, Any]]:
        with self._lock:
            return [dict(e) for e in self._events if e["id"] > cursor]

    def query(self, severity: str | None = None, category: str | None = None,
              limit: int | None = None) -> list[dict[str, Any]]:
        with self._lock:
            items = [dict(e) for e in self._events]
        if severity:
            items = [e for e in items if e["severity"] == severity]
        if category:
            items = [e for e in items if e["category"] == category]
        items.reverse()  # newest first
        return items[:limit] if limit else items

    def to_csv(self, severity: str | None = None, category: str | None = None) -> str:
        buf = io.StringIO()
        fields = ["id", "timestamp", "category", "severity", "description", "source", "status"]
        writer = csv.DictWriter(buf, fieldnames=fields, lineterminator="\n")
        writer.writeheader()
        for event in reversed(self.query(severity, category)):
            writer.writerow({k: event[k] for k in fields})
        return buf.getvalue()

    def __len__(self) -> int:
        with self._lock:
            return len(self._events)
