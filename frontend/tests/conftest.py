import os
import pytest


@pytest.fixture(scope="session")
def browser_context_args(browser_context_args):
    auth_path = os.path.join(os.path.dirname(__file__), "auth.json")
    if os.path.exists(auth_path):
        return {**browser_context_args, "storage_state": auth_path}
    return browser_context_args
