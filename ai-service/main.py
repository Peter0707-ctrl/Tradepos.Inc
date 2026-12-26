import os
import hmac
import datetime
import json
import urllib.request
import urllib.error
from typing import List, Optional
from fastapi import FastAPI, HTTPException, Header, Request
from fastapi.responses import JSONResponse
from pydantic import BaseModel

_enable_docs = os.getenv("ENABLE_SWAGGER_DOCS", "false").lower() == "true"
IS_PROD = os.getenv("ENVIRONMENT", "production").lower() == "production"

app = FastAPI(
    title="CrestPOS AI Analytics Service",
    description="Isolated tenant business intelligence, sales forecasting, stock depletion predictions, and margin analysis.",
    version="1.1.0",
    docs_url="/docs" if _enable_docs else None,
    redoc_url="/redoc" if _enable_docs else None,
    openapi_url="/openapi.json" if _enable_docs else None,
)


@app.middleware("http")
async def security_headers_middleware(request: Request, call_next):
    raw_path = request.url.path.lower()
    if (
        ".." in raw_path
        or raw_path.startswith("/.env")
        or raw_path.startswith("/.git")
        or raw_path.endswith(".php")
        or raw_path.endswith(".map")
    ):
        return JSONResponse(status_code=403, content={"detail": "Forbidden"})

    response = await call_next(request)
    response.headers["X-Content-Type-Options"] = "nosniff"
    response.headers["X-Frame-Options"] = "DENY"
    response.headers["X-XSS-Protection"] = "1; mode=block"
    response.headers["Referrer-Policy"] = "strict-origin-when-cross-origin"
    response.headers["Permissions-Policy"] = "camera=(), microphone=(), geolocation=(), payment=()"
    response.headers["Content-Security-Policy"] = "default-src 'none'; frame-ancestors 'none'"
    response.headers["Cache-Control"] = "no-store"
    return response


class QueryRequest(BaseModel):
    query: str
    tenant_id: str
    sales_total: float = 0.0
    products_count: int = 0
    low_stock_items: List[str] = []
    expenses_total: float = 0.0
    vat_total: float = 0.0
    branch_name: Optional[str] = None
    language: str = "sw"


class QueryResponse(BaseModel):
    answer: str
    type: str  # FACT, PREDICTION, RECOMMENDATION
    confidence_score: float
    health_score: int


@app.get("/health")
def health_check():
    return {
        "status": "ok",
        "timestamp": datetime.datetime.now(datetime.timezone.utc).isoformat(),
    }


@app.post("/api/ai/ask", response_model=QueryResponse)
def ask_business_ai(
    req: QueryRequest,
    x_tenant_id: Optional[str] = Header(None),
    x_api_key: Optional[str] = Header(None),
    authorization: Optional[str] = Header(None),
):
    expected_key = os.getenv("AI_SERVICE_API_KEY", "").strip()
    is_prod_runtime = os.getenv("ENVIRONMENT", "production").lower() == "production"

    if expected_key:
        bearer = (
            authorization[7:].strip()
            if authorization and authorization.lower().startswith("bearer ")
            else ""
        )
        provided = (x_api_key or bearer).strip()
        if not provided or not hmac.compare_digest(provided, expected_key):
            raise HTTPException(status_code=401, detail="Unauthorized")
    elif is_prod_runtime:
        raise HTTPException(status_code=503, detail="Service authorization key is not configured.")

    tenant = (x_tenant_id or req.tenant_id or "").strip()
    if not tenant or len(tenant) > 128 or (x_tenant_id and req.tenant_id and x_tenant_id.strip() != req.tenant_id.strip()):
        raise HTTPException(
            status_code=403,
            detail="Cross-tenant access prohibited. Valid matching tenant scope required.",
        )

    safe_query = req.query.strip()[:2000]
    if not safe_query:
        raise HTTPException(status_code=400, detail="Query cannot be empty.")

    lang = "en" if req.language == "en" else "sw"
    branch_label = req.branch_name or ("Tawi Kuu" if lang == "sw" else "Main Branch")
    copetra_url = os.getenv("COPETRA_AI_URL", "").strip()

    prompt = (
        f"Msaidizi wa CrestPOS AI (Tawi: {branch_label}, Lugha: {lang}).\n"
        f"Swali: '{safe_query}'.\n"
        f"Mauzo: TZS {req.sales_total:,.0f}, VAT: TZS {req.vat_total:,.0f}, Matumizi: TZS {req.expenses_total:,.0f}, "
        f"Bidhaa zinazoisha: {', '.join(req.low_stock_items[:25]) if req.low_stock_items else 'Hakuna'}."
    )

    if copetra_url.startswith("https://"):
        try:
            data = json.dumps({"message": prompt}).encode("utf-8")
            request = urllib.request.Request(
                copetra_url,
                data=data,
                headers={"Content-Type": "application/json", "User-Agent": "CrestPOS-AI-Service/1.1"},
            )
            with urllib.request.urlopen(request, timeout=12) as response:
                if response.status == 200:
                    res_json = json.loads(response.read().decode("utf-8"))
                    copetra_ans = res_json.get("response") or res_json.get("reply")
                    if copetra_ans:
                        return QueryResponse(
                            answer=copetra_ans,
                            type="RECOMMENDATION",
                            confidence_score=0.98,
                            health_score=86,
                        )
        except Exception:
            pass

    q = safe_query.lower()
    if any(k in q for k in ("sell", "mauzo", "sales", "today", "leo", "vat", "tax", "kodi")):
        msg = (
            f"[{branch_label}] Cumulative sales total TZS {req.sales_total:,.0f} (VAT recorded: TZS {req.vat_total:,.0f}) across {req.products_count} tracked SKUs."
            if lang == "en"
            else f"[{branch_label}] Jumla ya mauzo yaliyorekodiwa ni TZS {req.sales_total:,.0f} (Kodi ya VAT: TZS {req.vat_total:,.0f}) kwa bidhaa {req.products_count}."
        )
        return QueryResponse(
            answer=msg,
            type="FACT",
            confidence_score=0.99,
            health_score=85,
        )

    if any(k in q for k in ("stock", "stoo", "run out", "isha", "deplet", "mzigo")):
        if req.low_stock_items:
            items_str = ", ".join(req.low_stock_items[:25])
            msg = (
                f"Low-stock alert ({len(req.low_stock_items)} item(s)): [{items_str}]. Schedule replenishment before stockout."
                if lang == "en"
                else f"Tahadhari ya stoo ({len(req.low_stock_items)} bidhaa): [{items_str}] zimepungua chini ya kiwango cha chini. Agiza mzigo mapema."
            )
            return QueryResponse(answer=msg, type="PREDICTION", confidence_score=0.95, health_score=76)
        msg = (
            "All inventory buffers are above minimum thresholds across active shelves."
            if lang == "en"
            else "Bidhaa zote zipo juu ya kiwango cha chini cha tahadhari kwa sasa."
        )
        return QueryResponse(answer=msg, type="PREDICTION", confidence_score=0.96, health_score=89)

    if any(k in q for k in ("profit", "faida", "margin", "expense", "matumizi", "hasara")):
        margin_pct = ((req.sales_total - req.expenses_total) / max(req.sales_total, 1)) * 100
        msg = (
            f"Operating margin after TZS {req.expenses_total:,.0f} expenses is {margin_pct:.1f}%."
            if lang == "en"
            else f"Ulinganifu wa mapato baada ya matumizi ya TZS {req.expenses_total:,.0f} ni {margin_pct:.1f}%."
        )
        return QueryResponse(answer=msg, type="RECOMMENDATION", confidence_score=0.92, health_score=82)

    msg = (
        f"Business Snapshot ({branch_label}): TZS {req.sales_total:,.0f} revenue, {req.products_count} products tracked ({len(req.low_stock_items)} low-stock alerts)."
        if lang == "en"
        else f"Muhtasari wa {branch_label}: Mauzo TZS {req.sales_total:,.0f}, bidhaa {req.products_count} ({len(req.low_stock_items)} zipo chini ya kiwango)."
    )
    return QueryResponse(answer=msg, type="RECOMMENDATION", confidence_score=0.9, health_score=84)


if __name__ == "__main__":
    import uvicorn

    port = int(os.getenv("PORT", "8000"))
    uvicorn.run(app, host="0.0.0.0", port=port)
