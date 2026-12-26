import os
import sys

sys.path.insert(0, os.path.abspath(os.path.join(os.path.dirname(__file__), "..")))

from fastapi.testclient import TestClient
from main import app

client = TestClient(app)


def test_health_endpoint():
    res = client.get("/health")
    assert res.status_code == 200
    assert res.json()["status"] == "ok"


def test_blocks_path_traversal():
    res = client.get("/.env")
    assert res.status_code == 403


def test_requires_valid_api_key_and_tenant():
    os.environ["ENVIRONMENT"] = "production"
    os.environ["AI_SERVICE_API_KEY"] = "test-ai-secret-key-012345"

    unauth = client.post(
        "/api/ai/ask",
        json={"query": "mauzo ya leo", "tenant_id": "tenant-1"},
    )
    assert unauth.status_code == 401

    mismatch = client.post(
        "/api/ai/ask",
        headers={"X-API-Key": "test-ai-secret-key-012345", "X-Tenant-Id": "tenant-2"},
        json={"query": "mauzo ya leo", "tenant_id": "tenant-1"},
    )
    assert mismatch.status_code == 403


def test_returns_swahili_and_english_analytics():
    os.environ["ENVIRONMENT"] = "production"
    os.environ["AI_SERVICE_API_KEY"] = "test-ai-secret-key-012345"

    res_sw = client.post(
        "/api/ai/ask",
        headers={"X-API-Key": "test-ai-secret-key-012345", "X-Tenant-Id": "tenant-1"},
        json={
            "query": "Hali ya mauzo leo",
            "tenant_id": "tenant-1",
            "sales_total": 450000,
            "vat_total": 68644,
            "products_count": 32,
            "low_stock_items": ["Sukari 1kg"],
            "expenses_total": 50000,
            "language": "sw",
        },
    )
    assert res_sw.status_code == 200
    data = res_sw.json()
    assert "450,000" in data["answer"]
    assert data["type"] == "FACT"

    res_en = client.post(
        "/api/ai/ask",
        headers={"X-API-Key": "test-ai-secret-key-012345", "X-Tenant-Id": "tenant-1"},
        json={
            "query": "Which items are low stock?",
            "tenant_id": "tenant-1",
            "low_stock_items": ["Cooking Oil 5L"],
            "language": "en",
        },
    )
    assert res_en.status_code == 200
    assert "Cooking Oil 5L" in res_en.json()["answer"]
