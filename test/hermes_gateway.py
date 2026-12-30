"""Exercise an unmodified Hermes API server with a loopback model fixture.
Run as a standalone process. See docs/hermes.md for the pinned checkout.
"""

import asyncio
import json
import os
import secrets
import shutil
import socket
import subprocess
import sys
import tempfile
import time
from pathlib import Path

from aiohttp import web

root = Path(__file__).resolve().parents[1]
node = shutil.which("node")
if len(sys.argv) != 2 or not node or not __debug__:
    raise SystemExit(
        "Run python test/hermes_gateway.py PATH_TO_HERMES with Node on PATH and assertions enabled"
    )
checkout = Path(sys.argv[1]).resolve()
if not (checkout / "gateway/platforms/api_server.py").is_file():
    raise SystemExit("Expected a Hermes Agent checkout")
sys.path.insert(0, str(checkout))
# Never forward developer credentials or inherit a personal Hermes profile.
for k in list(os.environ):
    if k.upper() not in (
        "PATH",
        "SYSTEMROOT",
        "TEMP",
        "TMP",
        "WINDIR",
        "COMSPEC",
        "PATHEXT",
        "SYSTEMDRIVE",
    ):
        del os.environ[k]
scratch = tempfile.TemporaryDirectory(
    prefix="hatch-gateway-", ignore_cleanup_errors=True
)
home = Path(scratch.name)
os.chdir(home)
os.environ.update(
    HERMES_HOME=str(home),
    HOME=str(home),
    USERPROFILE=str(home),
    PYTHONUTF8="1",
    HERMES_NON_INTERACTIVE="1",
    HERMES_NO_AUTO_INSTALL="1",
)


def local_only(event, args):
    if (
        event == "socket.connect"
        and isinstance(args[1], tuple)
        and args[1][0] not in ("127.0.0.1", "::1")
    ):
        raise PermissionError("This test allows loopback only")


sys.addaudithook(local_only)

calls = []


async def respond(req):
    data = await req.json()
    count = len(data.get("tools") or [])
    text = json.dumps(data["messages"])
    calls.append(
        (count, "CSV export freezes" in text, "Write one concise GitHub" in text)
    )
    print("Upstream", req.path, "tools, fixture, instructions", calls[-1], flush=True)
    obj = {
        "id": "chatcmpl-fixture",
        "created": int(time.time()),
        "model": "hatch-fixture",
    }
    msg = {
        "role": "assistant",
        "content": json.dumps({"draft": "Which export size causes the freeze?"}),
    }
    if data.get("stream"):
        lines = [
            dict(
                **obj,
                object="chat.completion.chunk",
                choices=[{"index": 0, "delta": delta, "finish_reason": reason}],
            )
            for delta, reason in [(msg, None), ({}, "stop")]
        ]
        return web.Response(
            content_type="text/event-stream",
            text="".join("data: " + json.dumps(x) + "\n\n" for x in lines)
            + "data: [DONE]\n\n",
        )
    return web.json_response(
        dict(
            **obj,
            object="chat.completion",
            choices=[{"index": 0, "message": msg, "finish_reason": "stop"}],
            usage={"prompt_tokens": 30, "completion_tokens": 12, "total_tokens": 42},
        )
    )


async def main():
    app = web.Application()
    app.router.add_post("/v1/chat/completions", respond)
    runner = web.AppRunner(app)
    await runner.setup()
    await web.TCPSite(runner, "127.0.0.1", 0).start()
    url = "http://127.0.0.1:" + str(runner.addresses[0][1]) + "/v1"
    route = {
        "provider": "custom",
        "base_url": url,
        "model": "hatch-fixture",
        "api_key": "local-test-only",
    }
    cfg = {
        "model": {
            "default": "hatch-fixture",
            "provider": "custom",
            "base_url": url,
            "api_key": "local-test-only",
        },
        "platform_toolsets": {"api_server": []},
        "memory": {"memory_enabled": False, "user_profile_enabled": False},
        "agent": {"max_turns": 2},
    }
    cfg["auxiliary"] = {"title_generation": {"enabled": False}}
    (home / "config.yaml").write_text(json.dumps(cfg))
    from gateway.platforms.api_server import APIServerAdapter, PlatformConfig

    with socket.socket() as sock:
        sock.bind(("127.0.0.1", 0))
        port = sock.getsockname()[1]
    key = secrets.token_hex(32)
    adapter = APIServerAdapter(
        PlatformConfig(
            enabled=True,
            extra={
                "host": "127.0.0.1",
                "port": port,
                "key": key,
                "model_routes": {"hermes-agent": route},
            },
        )
    )
    if not await adapter.connect():
        raise RuntimeError("Could not start the test gateway")
    try:
        contract = json.loads((root / "examples/responsibility.json").read_text())
        contract.update(executor="hermes", reviewAt="2099-01-01T00:00:00Z")
        spec = home / "contract.json"
        spec.write_text(json.dumps(contract))
        for args in (["create", "atlas", str(spec)], ["activate", "atlas", "1"]):
            await asyncio.to_thread(
                subprocess.run,
                [
                    node,
                    "packages/cli/index.ts",
                    "responsibility",
                    *args,
                    "--home",
                    str(home / "journal"),
                ],
                cwd=root,
                check=True,
                stdout=subprocess.DEVNULL,
                timeout=30,
            )
        for expected in ["done", "duplicate"]:
            proc = await asyncio.create_subprocess_exec(
                node,
                "packages/cli/index.ts",
                "run",
                "examples/issues.json",
                "--responsibility",
                "atlas",
                "--hermes",
                "--home",
                str(home / "journal"),
                cwd=root,
                env=dict(
                    os.environ,
                    HERMES_URL=f"http://127.0.0.1:{port}",
                    HATCH_ISOLATED_HERMES="1",
                    HERMES_API_KEY=key,
                ),
                stdout=asyncio.subprocess.PIPE,
            )
            try:
                out, _ = await asyncio.wait_for(proc.communicate(), 90)
            except TimeoutError:
                proc.kill()
                await proc.wait()
                raise
            print(out.decode())
            assert proc.returncode == 0
            payload = json.loads(out)
            assert payload["id"] == "atlas" and payload["revision"] == 1
            results = payload["results"]
            assert len(results) == 1 and results[0]["status"] == expected
            if expected == "done":
                assert results[0]["draft"] == "Which export size causes the freeze?"
                assert results[0]["sources"] == [
                    f"https://github.com/example/atlas/issues/{number}"
                    for number in (42, 43)
                ]
        assert calls == [(0, True, True)], calls
    finally:
        await adapter.disconnect()
        await runner.cleanup()


try:
    asyncio.run(main())
finally:
    os.chdir(root)
    scratch.cleanup()
