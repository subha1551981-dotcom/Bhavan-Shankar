"""SQLite persistence layer with parameterized queries and clearly labeled DEMO DATA seeding."""

from __future__ import annotations

import json
import sqlite3
from contextlib import contextmanager
from datetime import datetime, timezone
from pathlib import Path
from typing import Iterator

from .config import DB_PATH
from .security import hash_passcode


def utc_now_iso() -> str:
    return datetime.now(timezone.utc).isoformat()


def init_db(db_path: Path = DB_PATH) -> None:
    """Initialize SQLite schema and seed baseline demo incident if empty."""
    db_path.parent.mkdir(parents=True, exist_ok=True)
    with sqlite3.connect(db_path) as conn:
        conn.execute("PRAGMA journal_mode=WAL;")
        conn.execute("PRAGMA foreign_keys=ON;")
        conn.executescript(
            """
            CREATE TABLE IF NOT EXISTS users (
                username TEXT PRIMARY KEY,
                display_name TEXT NOT NULL,
                role TEXT NOT NULL,
                passcode_hash TEXT NOT NULL,
                created_at TEXT NOT NULL
            );

            CREATE TABLE IF NOT EXISTS incidents (
                id TEXT PRIMARY KEY,
                title TEXT NOT NULL,
                disaster_type TEXT NOT NULL,
                region_name TEXT NOT NULL,
                center_lat REAL NOT NULL,
                center_lng REAL NOT NULL,
                status TEXT NOT NULL,
                provenance TEXT NOT NULL,
                created_at TEXT NOT NULL
            );

            CREATE TABLE IF NOT EXISTS media_assets (
                id TEXT PRIMARY KEY,
                incident_id TEXT NOT NULL REFERENCES incidents(id) ON DELETE CASCADE,
                filename TEXT NOT NULL,
                file_path TEXT NOT NULL,
                annotated_path TEXT,
                sha256 TEXT NOT NULL,
                media_type TEXT NOT NULL,
                role TEXT NOT NULL,
                status TEXT NOT NULL,
                width INTEGER,
                height INTEGER,
                frame_count INTEGER NOT NULL DEFAULT 1,
                sample_fps REAL,
                has_gps INTEGER NOT NULL DEFAULT 0,
                gnss_lat REAL,
                gnss_lng REAL,
                camera_json TEXT,
                inference_ms REAL,
                memory_rss_mb REAL,
                cache_hit INTEGER NOT NULL DEFAULT 0,
                provenance TEXT NOT NULL,
                error_message TEXT,
                created_at TEXT NOT NULL
            );

            CREATE TABLE IF NOT EXISTS detections (
                id TEXT PRIMARY KEY,
                incident_id TEXT NOT NULL REFERENCES incidents(id) ON DELETE CASCADE,
                asset_id TEXT NOT NULL REFERENCES media_assets(id) ON DELETE CASCADE,
                label TEXT NOT NULL,
                damage_class TEXT NOT NULL,
                confidence REAL NOT NULL,
                x1 REAL NOT NULL,
                y1 REAL NOT NULL,
                x2 REAL NOT NULL,
                y2 REAL NOT NULL,
                frame_index INTEGER NOT NULL DEFAULT 0,
                timestamp_sec REAL NOT NULL DEFAULT 0.0,
                lat REAL,
                lng REAL,
                uncertainty_m REAL,
                georef_status TEXT NOT NULL,
                provenance TEXT NOT NULL,
                model_name TEXT NOT NULL,
                created_at TEXT NOT NULL
            );

            CREATE TABLE IF NOT EXISTS facilities (
                id TEXT PRIMARY KEY,
                incident_id TEXT NOT NULL REFERENCES incidents(id) ON DELETE CASCADE,
                name TEXT NOT NULL,
                facility_type TEXT NOT NULL,
                lat REAL NOT NULL,
                lng REAL NOT NULL,
                capacity INTEGER NOT NULL,
                available_beds_or_slots INTEGER NOT NULL,
                operational_status TEXT NOT NULL,
                accessible INTEGER NOT NULL DEFAULT 1,
                nearest_blocked_road_m REAL,
                provenance TEXT NOT NULL
            );

            CREATE TABLE IF NOT EXISTS road_segments (
                id TEXT PRIMARY KEY,
                incident_id TEXT NOT NULL REFERENCES incidents(id) ON DELETE CASCADE,
                name TEXT NOT NULL,
                status TEXT NOT NULL,
                reason TEXT,
                coordinates_json TEXT NOT NULL,
                provenance TEXT NOT NULL
            );

            CREATE TABLE IF NOT EXISTS flood_zones (
                id TEXT PRIMARY KEY,
                incident_id TEXT NOT NULL REFERENCES incidents(id) ON DELETE CASCADE,
                name TEXT NOT NULL,
                depth_estimate_m REAL NOT NULL,
                severity TEXT NOT NULL,
                area_sq_km REAL NOT NULL,
                polygon_json TEXT NOT NULL,
                provenance TEXT NOT NULL
            );

            CREATE TABLE IF NOT EXISTS priority_zones (
                id TEXT PRIMARY KEY,
                incident_id TEXT NOT NULL REFERENCES incidents(id) ON DELETE CASCADE,
                name TEXT NOT NULL,
                priority_level TEXT NOT NULL,
                priority_score REAL NOT NULL,
                estimated_population INTEGER NOT NULL,
                severe_damage_count INTEGER NOT NULL,
                flooded_area_pct REAL NOT NULL,
                road_accessibility TEXT NOT NULL,
                nearest_hospital_name TEXT,
                nearest_hospital_km REAL,
                nearest_shelter_name TEXT,
                nearest_shelter_km REAL,
                centroid_lat REAL NOT NULL,
                centroid_lng REAL NOT NULL,
                polygon_json TEXT NOT NULL,
                rationale TEXT NOT NULL,
                recommended_actions_json TEXT NOT NULL,
                provenance TEXT NOT NULL
            );

            CREATE TABLE IF NOT EXISTS resources (
                id TEXT PRIMARY KEY,
                incident_id TEXT NOT NULL REFERENCES incidents(id) ON DELETE CASCADE,
                resource_type TEXT NOT NULL,
                name TEXT NOT NULL,
                total_units INTEGER NOT NULL,
                available_units INTEGER NOT NULL,
                unit_label TEXT NOT NULL,
                staging_lat REAL NOT NULL,
                staging_lng REAL NOT NULL,
                provenance TEXT NOT NULL
            );

            CREATE TABLE IF NOT EXISTS resource_allocations (
                id TEXT PRIMARY KEY,
                incident_id TEXT NOT NULL REFERENCES incidents(id) ON DELETE CASCADE,
                zone_id TEXT NOT NULL,
                zone_name TEXT NOT NULL,
                resource_id TEXT NOT NULL,
                resource_name TEXT NOT NULL,
                resource_type TEXT NOT NULL,
                quantity INTEGER NOT NULL,
                priority_level TEXT NOT NULL,
                status TEXT NOT NULL,
                rationale TEXT NOT NULL,
                approved_by TEXT,
                approved_at TEXT,
                provenance TEXT NOT NULL
            );

            CREATE TABLE IF NOT EXISTS agent_messages (
                id TEXT PRIMARY KEY,
                run_id TEXT NOT NULL,
                incident_id TEXT NOT NULL REFERENCES incidents(id) ON DELETE CASCADE,
                step_order INTEGER NOT NULL,
                agent_name TEXT NOT NULL,
                target_agent TEXT NOT NULL,
                summary TEXT NOT NULL,
                payload_json TEXT NOT NULL,
                duration_ms REAL NOT NULL,
                provenance TEXT NOT NULL,
                created_at TEXT NOT NULL
            );

            CREATE TABLE IF NOT EXISTS inference_cache (
                cache_key TEXT PRIMARY KEY,
                model_name TEXT NOT NULL,
                detections_json TEXT NOT NULL,
                inference_ms REAL NOT NULL,
                created_at TEXT NOT NULL
            );

            CREATE TABLE IF NOT EXISTS georef_benchmarks (
                id TEXT PRIMARY KEY,
                incident_id TEXT NOT NULL REFERENCES incidents(id) ON DELETE CASCADE,
                sample_count INTEGER NOT NULL,
                mean_error_m REAL NOT NULL,
                max_error_m REAL NOT NULL,
                rmse_m REAL NOT NULL,
                within_10m_pct REAL NOT NULL,
                meets_10m_target INTEGER NOT NULL,
                created_at TEXT NOT NULL
            );
            """
        )
        _seed_demo_data(conn)


@contextmanager
def get_db(db_path: Path = DB_PATH) -> Iterator[sqlite3.Connection]:
    conn = sqlite3.connect(db_path, check_same_thread=False)
    conn.row_factory = sqlite3.Row
    conn.execute("PRAGMA foreign_keys=ON;")
    try:
        yield conn
        conn.commit()
    except Exception:
        conn.rollback()
        raise
    finally:
        conn.close()


def _seed_demo_data(conn: sqlite3.Connection) -> None:
    """Seed clearly labeled DEMO DATA for immediate inspection on first launch."""
    now = utc_now_iso()
    existing_users = conn.execute("SELECT COUNT(*) FROM users").fetchone()[0]
    if existing_users == 0:
        # Non-privileged demo analyst & responder accounts for evaluation (Commander is claimed via bootstrap or env)
        demo_accounts = [
            ("analyst_demo", "GIS & CV Analyst (Demo)", "analyst", hash_passcode("resq-analyst-demo")),
            ("responder_demo", "Field Lead (Demo)", "responder", hash_passcode("resq-responder-demo")),
            ("viewer_demo", "Observer (Demo)", "viewer", hash_passcode("resq-viewer-demo")),
        ]
        conn.executemany(
            "INSERT INTO users (username, display_name, role, passcode_hash, created_at) VALUES (?, ?, ?, ?, ?)",
            [(u, d, r, h, now) for u, d, r, h in demo_accounts],
        )

    existing_incidents = conn.execute("SELECT COUNT(*) FROM incidents").fetchone()[0]
    if existing_incidents > 0:
        return

    inc_id = "inc-chennai-flood-demo"
    conn.execute(
        """
        INSERT INTO incidents (id, title, disaster_type, region_name, center_lat, center_lng, status, provenance, created_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
        """,
        (
            inc_id,
            "Adyar Basin Urban Flood & Cyclone Impact (DEMO DATA)",
            "flood",
            "Chennai South · Adyar & Velachery Corridor",
            12.9915,
            80.2337,
            "active",
            "demo_data",
            now,
        ),
    )

    facilities = [
        ("fac-1", inc_id, "Government Royapettah Trauma Centre", "hospital", 13.0542, 80.2641, 420, 68, "operational", 1, None, "demo_data"),
        ("fac-2", inc_id, "Velachery Relief & Medical Camp", "shelter", 12.9792, 80.2206, 800, 210, "operational", 1, None, "demo_data"),
        ("fac-3", inc_id, "Guindy Industrial Fire & Rescue Station", "fire_station", 13.0087, 80.2121, 60, 24, "operational", 1, None, "demo_data"),
        ("fac-4", inc_id, "Adyar Multi-Specialty Hospital", "hospital", 13.0065, 80.2564, 260, 19, "limited", 0, 185.0, "demo_data"),
        ("fac-5", inc_id, "Perungudi Community Cyclone Shelter", "shelter", 12.9654, 80.2461, 650, 340, "operational", 1, None, "demo_data"),
    ]
    conn.executemany(
        """
        INSERT INTO facilities (
            id, incident_id, name, facility_type, lat, lng, capacity,
            available_beds_or_slots, operational_status, accessible, nearest_blocked_road_m, provenance
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        """,
        facilities,
    )

    roads = [
        (
            "road-1",
            inc_id,
            "Velachery Main Road (Northbound)",
            "blocked",
            "1.4m flood inundation & debris obstruction",
            json.dumps([[12.9760, 80.2210], [12.9865, 80.2228], [12.9960, 80.2245]]),
            "demo_data",
        ),
        (
            "road-2",
            inc_id,
            "Sardar Patel Road (Adyar Bridge Approach)",
            "partially_blocked",
            "Fallen power pylon on east lane; single-lane emergency passable",
            json.dumps([[13.0058, 80.2380], [13.0063, 80.2485], [13.0068, 80.2580]]),
            "demo_data",
        ),
        (
            "road-3",
            inc_id,
            "OMR / Rajiv Gandhi Salai Bypass",
            "accessible",
            "Elevated corridor clear for heavy rescue vehicles",
            json.dumps([[12.9650, 80.2480], [12.9820, 80.2495], [13.0020, 80.2510]]),
            "demo_data",
        ),
        (
            "road-4",
            inc_id,
            "Guindy–Mount Poonamallee Arterial",
            "accessible",
            "Clear drainage; staging corridor open",
            json.dumps([[13.0080, 80.2050], [13.0085, 80.2140], [13.0095, 80.2250]]),
            "demo_data",
        ),
    ]
    conn.executemany(
        "INSERT INTO road_segments (id, incident_id, name, status, reason, coordinates_json, provenance) VALUES (?, ?, ?, ?, ?, ?, ?)",
        roads,
    )

    floods = [
        (
            "flood-1",
            inc_id,
            "Velachery Low-Lying Basin",
            1.45,
            "severe",
            2.35,
            json.dumps([[12.974, 80.216], [12.974, 80.228], [12.988, 80.228], [12.988, 80.216]]),
            "demo_data",
        ),
        (
            "flood-2",
            inc_id,
            "Kotturpuram Riverbank Overbank",
            0.85,
            "moderate",
            1.42,
            json.dumps([[13.012, 80.236], [13.012, 80.249], [13.022, 80.249], [13.022, 80.236]]),
            "demo_data",
        ),
    ]
    conn.executemany(
        "INSERT INTO flood_zones (id, incident_id, name, depth_estimate_m, severity, area_sq_km, polygon_json, provenance) VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
        floods,
    )

    demo_asset_id = "asset-demo-uav-01"
    conn.execute(
        """
        INSERT INTO media_assets (
            id, incident_id, filename, file_path, annotated_path, sha256, media_type, role,
            status, width, height, frame_count, sample_fps, has_gps, gnss_lat, gnss_lng,
            camera_json, inference_ms, memory_rss_mb, cache_hit, provenance, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        """,
        (
            demo_asset_id,
            inc_id,
            "demo_adyar_uav_survey.jpg",
            "demo://survey",
            None,
            "demo-sha256-placeholder",
            "image",
            "primary",
            "completed",
            1280,
            720,
            1,
            None,
            1,
            12.9830,
            80.2235,
            json.dumps({"altitude_m": 120.0, "pitch_deg": -75.0, "yaw_deg": 15.0}),
            0.0,
            0.0,
            0,
            "demo_data",
            now,
        ),
    )

    demo_detections = [
        ("det-demo-1", inc_id, demo_asset_id, "flooded_area", "severe", 0.91, 140, 210, 620, 560, 0, 0.0, 12.9815, 80.2225, 4.2, "georeferenced", "demo_data", "DEMO-SEED", now),
        ("det-demo-2", inc_id, demo_asset_id, "damaged_building", "severe", 0.87, 650, 190, 840, 390, 0, 0.0, 12.9828, 80.2241, 4.8, "georeferenced", "demo_data", "DEMO-SEED", now),
        ("det-demo-3", inc_id, demo_asset_id, "person", "moderate", 0.84, 710, 410, 748, 475, 0, 0.0, 12.9831, 80.2244, 5.1, "georeferenced", "demo_data", "DEMO-SEED", now),
        ("det-demo-4", inc_id, demo_asset_id, "vehicle", "moderate", 0.89, 320, 420, 460, 510, 0, 0.0, 12.9808, 80.2218, 4.6, "georeferenced", "demo_data", "DEMO-SEED", now),
        ("det-demo-5", inc_id, demo_asset_id, "blocked_road", "severe", 0.92, 90, 480, 580, 650, 0, 0.0, 13.0165, 80.2420, 5.5, "georeferenced", "demo_data", "DEMO-SEED", now),
        ("det-demo-6", inc_id, demo_asset_id, "building", "minor", 0.79, 910, 160, 1140, 340, 0, 0.0, 13.0172, 80.2435, 6.0, "georeferenced", "demo_data", "DEMO-SEED", now),
    ]
    conn.executemany(
        """
        INSERT INTO detections (
            id, incident_id, asset_id, label, damage_class, confidence,
            x1, y1, x2, y2, frame_index, timestamp_sec, lat, lng,
            uncertainty_m, georef_status, provenance, model_name, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        """,
        demo_detections,
    )

    zones = [
        (
            "zone-1",
            inc_id,
            "Sector A · Velachery Basin (DEMO)",
            "critical",
            88.5,
            14200,
            2,
            68.0,
            "cut_off",
            "Government Royapettah Trauma Centre",
            9.1,
            "Velachery Relief & Medical Camp",
            0.4,
            12.9810,
            80.2220,
            json.dumps([[12.974, 80.216], [12.974, 80.228], [12.988, 80.228], [12.988, 80.216]]),
            "Critical flood depth (1.45m) combined with Velachery Main Road closure cuts off ground ambulances; requires inflatable rescue boats and medical kits via OMR bypass.",
            json.dumps([
                "Deploy 2 inflatable rescue boat units from Guindy staging via OMR bypass",
                "Route evacuees to Velachery Relief & Medical Camp (210 slots open)",
                "Stage 40 emergency medical kits and 3,000L potable water"
            ]),
            "demo_data",
        ),
        (
            "zone-2",
            inc_id,
            "Sector B · Kotturpuram Riverbank (DEMO)",
            "high",
            69.0,
            6800,
            1,
            41.0,
            "restricted",
            "Government Royapettah Trauma Centre",
            5.2,
            "Perungudi Community Cyclone Shelter",
            5.8,
            13.0170,
            80.2425,
            json.dumps([[13.012, 80.236], [13.012, 80.249], [13.022, 80.249], [13.022, 80.236]]),
            "Overbank flooding (0.85m) and partial lane blockage on Sardar Patel Road restrict access to Adyar Hospital.",
            json.dumps([
                "Dispatch 1 Swift Water Rescue Team and 2 ambulances via Guindy arterial",
                "Clear fallen pylon debris on Sardar Patel Road eastbound lane"
            ]),
            "demo_data",
        ),
    ]
    conn.executemany(
        """
        INSERT INTO priority_zones (
            id, incident_id, name, priority_level, priority_score, estimated_population,
            severe_damage_count, flooded_area_pct, road_accessibility,
            nearest_hospital_name, nearest_hospital_km, nearest_shelter_name, nearest_shelter_km,
            centroid_lat, centroid_lng, polygon_json, rationale, recommended_actions_json, provenance
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        """,
        zones,
    )

    resources = [
        ("res-1", inc_id, "boat", "Inflatable Flood Rescue Boats (Unit Alpha)", 8, 6, "boats", 13.0087, 80.2121, "demo_data"),
        ("res-2", inc_id, "rescue_team", "NDRF / SDRF Swift Water Teams", 6, 4, "teams", 13.0087, 80.2121, "demo_data"),
        ("res-3", inc_id, "ambulance", "ALS Emergency Ambulances", 10, 7, "vehicles", 13.0542, 80.2641, "demo_data"),
        ("res-4", inc_id, "medical_kit", "Trauma & Waterborne Medical Kits", 120, 95, "kits", 12.9792, 80.2206, "demo_data"),
        ("res-5", inc_id, "water_liter", "Potable Water Tankers & Pouches", 15000, 12000, "liters", 12.9654, 80.2461, "demo_data"),
        ("res-6", inc_id, "food_pack", "Ready-to-Eat Emergency Ration Packs", 3500, 2900, "packs", 12.9654, 80.2461, "demo_data"),
        ("res-7", inc_id, "heavy_equipment", "Debris Clearance & Dewatering Pumps", 5, 4, "units", 13.0087, 80.2121, "demo_data"),
    ]
    conn.executemany(
        """
        INSERT INTO resources (
            id, incident_id, resource_type, name, total_units, available_units,
            unit_label, staging_lat, staging_lng, provenance
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        """,
        resources,
    )

    allocations = [
        ("alloc-1", inc_id, "zone-1", "Sector A · Velachery Basin (DEMO)", "res-1", "Inflatable Flood Rescue Boats (Unit Alpha)", "boat", 2, "critical", "recommended", "Velachery Main Road is flooded at 1.45m; boats provide immediate access to 14,200 residents.", None, None, "demo_data"),
        ("alloc-2", inc_id, "zone-1", "Sector A · Velachery Basin (DEMO)", "res-4", "Trauma & Waterborne Medical Kits", "medical_kit", 40, "critical", "recommended", "Supports Velachery Relief & Medical Camp triage for moderate/severe trauma cases.", None, None, "demo_data"),
        ("alloc-3", inc_id, "zone-2", "Sector B · Kotturpuram Riverbank (DEMO)", "res-2", "NDRF / SDRF Swift Water Teams", "rescue_team", 1, "high", "recommended", "Single-lane access remains passable on Sardar Patel Road; swift water team can evacuate riverbank structures.", None, None, "demo_data"),
    ]
    conn.executemany(
        """
        INSERT INTO resource_allocations (
            id, incident_id, zone_id, zone_name, resource_id, resource_name, resource_type,
            quantity, priority_level, status, rationale, approved_by, approved_at, provenance
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        """,
        allocations,
    )

    demo_run_id = "run-demo-seed"
    agent_msgs = [
        ("amsg-1", demo_run_id, inc_id, 1, "Image Intelligence Agent", "Damage Assessment Agent", "Catalogued 6 geo-located detections across Velachery and Kotturpuram sectors (DEMO DATA).", json.dumps({"detections_count": 6, "classes": {"flooded_area": 1, "damaged_building": 1, "person": 1, "vehicle": 1, "blocked_road": 1, "building": 1}}), 14.2, "demo_data", now),
        ("amsg-2", demo_run_id, inc_id, 2, "Damage Assessment Agent", "Geospatial Intelligence Agent", "Classified 3 severe, 2 moderate, and 1 minor damage impacts across detected structures and roads.", json.dumps({"severity_counts": {"severe": 3, "moderate": 2, "minor": 1, "no_visible_damage": 0, "unknown": 0}}), 11.8, "demo_data", now),
        ("amsg-3", demo_run_id, inc_id, 3, "Geospatial Intelligence Agent", "Emergency Prioritisation Agent", "Identified Velachery Main Road closure cutting off direct hospital access; OMR bypass and Guindy arterial remain open.", json.dumps({"accessible_facilities": 4, "isolated_facilities": 1, "blocked_roads": 1}), 18.5, "demo_data", now),
        ("amsg-4", demo_run_id, inc_id, 4, "Emergency Prioritisation Agent", "Emergency Response Agent", "Ranked Sector A (Velachery Basin) Critical (88.5/100) and Sector B (Kotturpuram) High (69.0/100).", json.dumps({"top_zone": "Sector A · Velachery Basin (DEMO)", "top_score": 88.5}), 9.4, "demo_data", now),
        ("amsg-5", demo_run_id, inc_id, 5, "Emergency Response Agent", "Human Commander Approval Queue", "Prepared 3 resource allocation proposals awaiting human commander approval.", json.dumps({"pending_approvals": 3}), 12.1, "demo_data", now),
    ]
    conn.executemany(
        """
        INSERT INTO agent_messages (
            id, run_id, incident_id, step_order, agent_name, target_agent,
            summary, payload_json, duration_ms, provenance, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        """,
        agent_msgs,
    )
