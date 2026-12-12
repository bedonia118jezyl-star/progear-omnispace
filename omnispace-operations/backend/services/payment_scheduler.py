
import asyncio
import logging

from backend.services.payment_service import (
    process_expired_online_payments,
)


logger = logging.getLogger(__name__)

PAYMENT_EXPIRATION_INTERVAL = 60


async def payment_expiration_scheduler():
    logger.info("Payment expiration scheduler started.")

    while True:
        try:
            result = await asyncio.to_thread(
                process_expired_online_payments,
                100,
            )

            logger.info(
                "Payment expiration check completed: %s",
                result,
            )

        except Exception:
            logger.exception(
                "Payment expiration scheduler encountered an error."
            )

        await asyncio.sleep(PAYMENT_EXPIRATION_INTERVAL)
