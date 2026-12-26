"""사진은 한 번에 한 장씩 분석 (박사 2026-12-21). 동시에 온 사진은 줄을 서고, 줄에 있는 같은 사진은 409."""
import asyncio
import os
import sys

sys.path.insert(0, os.path.join(os.path.dirname(__file__), ".."))
import app as server  # noqa: E402
from fastapi import HTTPException  # noqa: E402

state = {"now": 0, "max": 0, "order": []}


async def fake_run(photo, back_photo, device_id, process, position, material, job_id, *rest):
    state["now"] += 1
    state["max"] = max(state["max"], state["now"])
    state["order"].append(job_id)
    await asyncio.sleep(0.2)
    state["now"] -= 1
    return {"id": job_id}


server._analyze_run = fake_run
server._by_job = lambda uid, jid: None
user = {"id": "u1", "role": "student"}


def call(job):
    return server.analyze(photo=None, back_photo=None, device_id="", process="", position="", material="", job_id=job,
                          work_type="plate", pipe_od_mm="", eval_id="", specimen_no="", queued="", taken_at="",
                          block_mm="", focal35="", user=user)


async def main():
    tasks = [asyncio.create_task(call(f"job-aaaa{i}")) for i in range(3)]
    await asyncio.sleep(0.05)
    # 줄에 선 사진은 진행 단계가 wait, 앞에 몇 장인지 보인다
    assert server.get_progress("job-aaaa2") == {"stage": "wait", "ahead": 1}, server.get_progress("job-aaaa2")
    # 줄에 이미 있는 같은 사진을 또 보내면 409
    try:
        await call("job-aaaa2")
        raise AssertionError("409 아님")
    except HTTPException as e:
        assert e.status_code == 409
    out = await asyncio.gather(*tasks)
    assert [o["id"] for o in out] == ["job-aaaa0", "job-aaaa1", "job-aaaa2"]
    assert state["max"] == 1, state
    assert state["order"] == ["job-aaaa0", "job-aaaa1", "job-aaaa2"], state
    assert server._WAITING == []
    # 분석이 실패해도 줄이 막히지 않는다
    async def boom(*a):
        raise HTTPException(500, "x")
    server._analyze_run = boom
    try:
        await call("job-aaaa9")
    except HTTPException:
        pass
    server._analyze_run = fake_run
    assert (await call("job-aaaa10"))["id"] == "job-aaaa10" and server._WAITING == []
    print("one_at_a_time_check OK")


asyncio.run(main())
