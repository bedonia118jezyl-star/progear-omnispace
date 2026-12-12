
from fastapi import APIRouter, Depends

from backend.auth import get_current_user
from backend.user_service import identify_user
from backend.permissions import ROLE_PERMISSIONS

router = APIRouter(prefix="/auth", tags=["Authentication"])


@router.get("/me")
def get_current_staff(
    auth_user=Depends(get_current_user)
):
    user = identify_user(auth_user)

    if user["account_type"] != "staff":
        from fastapi import HTTPException, status

        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Staff access required."
        )

    permissions = ROLE_PERMISSIONS.get(user["role"], set())

    return {
        **user,
        "permissions": sorted(permissions)
    }
