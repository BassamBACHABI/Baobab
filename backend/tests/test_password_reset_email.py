"""E-mail « mot de passe oublié » : contenu et garde-fou de sécurité (sans backend ni base)."""
import importlib
import os

import pytest


@pytest.fixture
def emailer(monkeypatch):
    monkeypatch.setenv("FRONTEND_URL", "https://erumi.fr")
    import emailer as mod
    return importlib.reload(mod)


def test_reset_email_has_https_link_with_token(emailer):
    subject, html = emailer.password_reset_email("tok_ABC-123")
    assert subject == "Réinitialisez votre mot de passe"
    assert 'href="https://erumi.fr/reset-password?token=tok_ABC-123"' in html
    assert "1 heure" in html


def test_reset_email_passes_safety_guard(emailer):
    subject, html = emailer.password_reset_email("tok_ABC-123")
    emailer._assert_safe_email(subject, html)  # lève une exception si le modèle est refusé


def test_reset_email_local_http_shows_link_as_text(monkeypatch):
    monkeypatch.setenv("FRONTEND_URL", "http://localhost:3000")
    import emailer as mod
    mod = importlib.reload(mod)
    subject, html = mod.password_reset_email("tok_local")
    assert "<a " not in html
    assert "http://localhost:3000/reset-password?token=tok_local" in html
    mod._assert_safe_email(subject, html)
