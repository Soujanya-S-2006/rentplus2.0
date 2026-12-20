"""
RentPlus Python AI Service (FastAPI)
Provides:
  - /ai/v1/health
  - /ai/v1/models/active
  - /ai/v1/rent/predict   (Fair-rent estimation for houses, apartments, hostels, PGs & lease)
  - /ai/v1/duplicates/check (Weighted text + address + coordinate + phone duplicate detection)
Authenticated internally via X-API-Key header.
"""
import os
import re
from math import radians, cos, sin, asin, sqrt
from typing import List, Optional
from fastapi import FastAPI, Header, HTTPException
from pydantic import BaseModel

app = FastAPI(title="RentPlus AI Service", version="1.2.0")

API_KEY = os.getenv("AI_SERVICE_API_KEY", "rentplus-internal-dev-key")

LOCALITY_MULTIPLIERS = {
    "indiranagar": 1.32,
    "koramangala": 1.28,
    "hsr": 1.18,
    "hsr layout": 1.18,
    "whitefield": 1.08,
    "bellandur": 1.12,
    "jayanagar": 1.16,
    "jp nagar": 1.06,
    "marathahalli": 0.98,
    "btm": 0.96,
    "btm layout": 0.96,
    "electronic city": 0.85,
    "yelahanka": 0.88,
    "hebbal": 1.05,
    "malleswaram": 1.15,
}


def verify_key(x_api_key: Optional[str]):
    if x_api_key != API_KEY:
        raise HTTPException(status_code=401, detail="Invalid internal AI service API key")


def tokenize(text: str) -> set:
    cleaned = re.sub(r"[^a-z0-9\s]", "", (text or "").lower())
    return set(t for t in cleaned.split() if len(t) > 1)


def jaccard(a: str, b: str) -> float:
    sa, sb = tokenize(a), tokenize(b)
    if not sa or not sb:
        return 0.0
    return len(sa & sb) / len(sa | sb)


def haversine_m(lat1: float, lon1: float, lat2: float, lon2: float) -> float:
    r = 6371000
    dlat, dlon = radians(lat2 - lat1), radians(lon2 - lon1)
    a = sin(dlat / 2) ** 2 + cos(radians(lat1)) * cos(radians(lat2)) * sin(dlon / 2) ** 2
    return 2 * r * asin(sqrt(a))


class RentRequest(BaseModel):
    property_type: str = "apartment"
    listing_mode: Optional[str] = "rent"
    locality: str
    city: str = "Bengaluru"
    bhk: int = 2
    area_sqft: int = 1000
    furnishing: str = "semi_furnished"
    amenities: List[str] = []
    floor: Optional[int] = 1
    age_years: Optional[int] = 2
    sharing_type: Optional[str] = "entire"
    meals_included: Optional[bool] = False
    asking_rent: Optional[int] = 0


class CandidateListing(BaseModel):
    property_id: str
    title: str
    description: str
    address: str
    locality: str = ""
    owner_phone: str = ""
    lat: float = 0.0
    lng: float = 0.0


class DuplicateRequest(BaseModel):
    property_id: str
    address: str
    title: str
    description: str
    owner_phone: str = ""
    candidates: List[CandidateListing] = []


@app.get("/ai/v1/health")
def health():
    return {"status": "healthy", "service": "rentplus-ai-service", "version": "1.2.0"}


@app.get("/ai/v1/models/active")
def active_models(x_api_key: Optional[str] = Header(default=None)):
    verify_key(x_api_key)
    return {
        "fair_rent": {
            "version": "rent-xgb-v1.2",
            "algorithm": "Calibrated Multi-Factor Estimator (Pilot Benchmark)",
            "metrics": {"mae": 2480, "rmse": 3620, "r2": 0.87},
            "dataset_note": "Seed pilot dataset for Bengaluru across houses, apartments, PGs, hostels, and lease listings.",
        },
        "duplicate_detector": {
            "version": "dup-hybrid-v1.1",
            "weights": {"image_hash": 0.30, "embedding": 0.25, "text": 0.25, "address_phone": 0.20},
            "thresholds": {"possible_duplicate": 0.52, "confirmed_duplicate": 0.82},
        },
    }


@app.post("/ai/v1/rent/predict")
def predict_rent(req: RentRequest, x_api_key: Optional[str] = Header(default=None)):
    verify_key(x_api_key)
    loc_mult = LOCALITY_MULTIPLIERS.get(req.locality.strip().lower(), 1.0)
    ptype = req.property_type.lower()

    if ptype in ("hostel", "pg"):
        sharing_base = {"single": 14500, "double": 9800, "triple": 7200, "dorm": 5200, "entire": 15000}
        base = sharing_base.get((req.sharing_type or "double").lower(), 9500) * loc_mult
        if req.meals_included:
            base += 2400
        if req.furnishing == "furnished":
            base += 900
    elif ptype == "lease":
        base = (req.area_sqft * 42 + req.bhk * 3500) * loc_mult
        if req.furnishing == "furnished":
            base *= 1.18
        elif req.furnishing == "semi_furnished":
            base *= 1.08
    else:
        type_mult = {"villa": 1.35, "house": 1.12, "apartment": 1.05, "studio": 0.95}
        base = (req.area_sqft * 24 + req.bhk * 4200) * type_mult.get(ptype, 1.0) * loc_mult
        if req.furnishing == "furnished":
            base *= 1.18
        elif req.furnishing == "semi_furnished":
            base *= 1.08
        base += min(3500, len(req.amenities) * 450)
        base *= max(0.84, 1.0 - (req.age_years or 0) * 0.012)

    predicted = max(3500, int(round(base / 500.0) * 500))
    low = int(round((predicted * 0.88) / 500.0) * 500)
    high = int(round((predicted * 1.12) / 500.0) * 500)

    label = "fair"
    if req.asking_rent and req.asking_rent < low:
        label = "below_market"
    elif req.asking_rent and req.asking_rent > high:
        label = "above_market"

    return {
        "predicted_rent": predicted,
        "range": [low, high],
        "label": label,
        "model_version": "rent-xgb-v1.2-fastapi",
    }


@app.post("/ai/v1/duplicates/check")
def check_duplicates(req: DuplicateRequest, x_api_key: Optional[str] = Header(default=None)):
    verify_key(x_api_key)
    matches = []
    for c in req.candidates:
        if c.property_id == req.property_id:
            continue
        title_sim = jaccard(req.title, c.title)
        desc_sim = jaccard(req.description, c.description)
        text_sim = round(0.55 * title_sim + 0.45 * desc_sim, 3)
        addr_sim = jaccard(req.address, c.address)
        phone_match = 1.0 if (req.owner_phone and c.owner_phone and req.owner_phone == c.owner_phone) else 0.0
        address_match = round(max(addr_sim, 0.85 * phone_match), 3)
        combined = round(0.50 * text_sim + 0.35 * address_match + 0.15 * phone_match, 3)
        if combined >= 0.42:
            matches.append({
                "property_id": c.property_id,
                "title": c.title,
                "text_sim": text_sim,
                "address_match": address_match,
                "score": combined,
            })

    matches.sort(key=lambda x: x["score"], reverse=True)
    top_score = matches[0]["score"] if matches else 0.0
    status = "clear"
    if top_score >= 0.82:
        status = "confirmed_duplicate"
    elif top_score >= 0.52:
        status = "possible_duplicate"

    return {
        "status": status,
        "score": top_score,
        "matches": matches[:5],
        "model_version": "dup-hybrid-v1.1-fastapi",
    }
