from types import SimpleNamespace

from backend.services import product_lifecycle_service


class FakeRpc:
    def __init__(self, result):
        self.result = result

    def execute(self):
        return SimpleNamespace(data=self.result)


class FakeClient:
    def __init__(self):
        self.calls = []

    def rpc(self, name, params):
        self.calls.append((name, params))
        return FakeRpc({"product_id": params["p_product_id"], "is_active": params["p_is_active"], "changed": True})


def test_status_change_uses_authenticated_staff_actor(monkeypatch):
    client = FakeClient()
    monkeypatch.setattr(product_lifecycle_service, "admin_supabase", client)

    result = product_lifecycle_service.set_product_active(42, False, 9)

    assert result == {"product_id": 42, "is_active": False, "changed": True}
    assert client.calls == [
        (
            "set_product_active",
            {"p_product_id": 42, "p_is_active": False, "p_actor_staff_id": 9},
        )
    ]


def test_missing_product_status_rpc_result_is_not_success(monkeypatch):
    class MissingClient:
        def rpc(self, _name, _params):
            return FakeRpc(None)

    monkeypatch.setattr(product_lifecycle_service, "admin_supabase", MissingClient())

    try:
        product_lifecycle_service.set_product_active(404, True, 9)
    except Exception as exc:
        assert getattr(exc, "status_code", None) == 404
    else:
        raise AssertionError("Missing product must not be reported as changed.")
