from types import SimpleNamespace
from unittest.mock import MagicMock

from app.services import ai_service, ai_voice_service


def test_stream_uses_configured_client():
    client = MagicMock()
    client.models.generate_content_stream.return_value = iter(
        [SimpleNamespace(text="partial"), SimpleNamespace(text=None)]
    )

    assert list(ai_service._try_model(client, "test-model", ["prompt"])) == ["partial"]
    client.models.generate_content_stream.assert_called_once_with(
        model="test-model", contents=["prompt"]
    )


def test_text_uses_configured_client(monkeypatch):
    client = MagicMock()
    client.models.generate_content.return_value = SimpleNamespace(text="answer")
    monkeypatch.setattr(ai_service, "create_gemini_client", lambda db: client)
    monkeypatch.setattr(ai_service, "get_gemini_config", lambda db: ("test", "test-model"))

    assert ai_service._generate_single_prompt("prompt") == "answer"
    client.models.generate_content.assert_called_once_with(model="test-model", contents="prompt")
    client.__exit__.assert_called_once()


def test_photo_sends_binary_part(monkeypatch):
    client = MagicMock()
    client.models.generate_content.return_value = SimpleNamespace(text="observation")
    monkeypatch.setattr(ai_service, "create_gemini_client", lambda db: client)
    monkeypatch.setattr(ai_service, "get_gemini_config", lambda db: ("test", "test-model"))

    assert ai_service.analyze_device_image_with_vision("data:image/jpeg;base64,aW1hZ2U=") == "observation"
    image = client.models.generate_content.call_args.kwargs["contents"][-1]
    assert image.inline_data.data == b"image"
    assert image.inline_data.mime_type == "image/jpeg"
    client.close.assert_called_once()


def test_audio_sends_binary_part(monkeypatch):
    client = MagicMock()
    client.models.generate_content.return_value = SimpleNamespace(text="transcription")
    monkeypatch.setattr(ai_voice_service, "create_gemini_client", lambda db: client)
    monkeypatch.setattr(ai_voice_service, "get_gemini_config", lambda db: ("test", "test-model"))

    assert ai_voice_service.transcribe_voice_message_with_gemini("YXVkaW8=") == "transcription"
    audio = client.models.generate_content.call_args.kwargs["contents"][-1]
    assert audio.inline_data.data == b"audio"
    assert audio.inline_data.mime_type == "audio/ogg"
    client.close.assert_called_once()
