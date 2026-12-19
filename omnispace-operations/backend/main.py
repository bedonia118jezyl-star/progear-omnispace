import asyncio
import os
from contextlib import asynccontextmanager

from backend.services.payment_scheduler import payment_expiration_scheduler
from backend.supabase_client import PROFILE

from fastapi import FastAPI

from backend.routers.products import router as products_router
from backend.routers.checkout import router as checkout_router
from backend.routers.brands import router as brands_router
from backend.routers.activities import router as activities_router
from backend.routers.departments import router as departments_router
from backend.routers import inventory
from backend.routers import suppliers
from backend.routers import purchases
from backend.routers import pos
from backend.routers.returns import router as returns_router
from backend.routers.payments import router as payments_router
from backend.routers.orders import router as orders_router
from backend.routers.cancellations import router as cancellations_router
from fastapi.middleware.cors import CORSMiddleware
from backend.routers.auth import router as auth_router
from backend.routers.customers import router as customers_router
from backend.routers.staff import router as staff_router
from backend.routers import reports
from backend.routers import wishlist
from backend.routers import reviews
from backend.routers import loyalty
from backend.routers import settings


@asynccontextmanager
async def lifespan(app: FastAPI):
    # Expiration mutations are production-only by default. A local operator
    # may opt in explicitly after confirming the disposable target.
    scheduler_enabled = PROFILE == "production" or (
        PROFILE == "local"
        and os.getenv("PROGEAR_ENABLE_PAYMENT_SCHEDULER", "").lower() == "true"
    )
    scheduler_task = (
        asyncio.create_task(payment_expiration_scheduler()) if scheduler_enabled else None
    )
    try:
        yield
    finally:
        if scheduler_task is not None:
            scheduler_task.cancel()
            try:
                await scheduler_task
            except asyncio.CancelledError:
                pass


app = FastAPI(
    title="ProGear Sports Center API",
    description="Backend API for OmniSpace Sports Management System",
    version="1.0.0",
    lifespan=lifespan,
)

# Add the deployed frontend domain through FRONTEND_URL.
# Multiple origins can be comma-separated if needed.
frontend_origins = [
    origin.strip()
    for origin in os.getenv(
        "FRONTEND_URL",
        "https://progear-omnispace.vercel.app",
    ).split(",")
    if origin.strip()
]

app.add_middleware(
    CORSMiddleware,
    allow_origins=[
        "http://localhost:3000",
        "http://127.0.0.1:3000",
        "http://localhost:3004",
        "http://127.0.0.1:3004",
        *frontend_origins,
    ],
    allow_credentials=False,
    allow_methods=["*"],
    allow_headers=["*"],
)

app.include_router(products_router)
app.include_router(checkout_router)
app.include_router(brands_router)
app.include_router(activities_router)
app.include_router(departments_router)
app.include_router(inventory.router)
app.include_router(suppliers.router)
app.include_router(purchases.router)
app.include_router(pos.router)
app.include_router(returns_router)
app.include_router(payments_router)
app.include_router(orders_router)
app.include_router(cancellations_router)
app.include_router(auth_router)
app.include_router(customers_router)
app.include_router(staff_router)
app.include_router(reports.router)
app.include_router(wishlist.router)
app.include_router(reviews.router)
app.include_router(loyalty.router)
app.include_router(settings.router)


@app.get("/")
def home():
    return {
        "message": "Welcome to ProGear Sports Center API",
        "status": "running",
    }


@app.get("/health")
def health_check():
    return {"status": "healthy"}
