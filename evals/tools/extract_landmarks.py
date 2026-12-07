#!/usr/bin/env python3
"""Extract a landmark sequence from a clip with the same MediaPipe Pose Landmarker model the app ships.

Owner-run helper (not part of make check, not in the app's dependencies). It reads a video (.y4m, .mp4, ...) and
writes evals/landmarks/<clip>.json in the format evals/lib/clips.ts expects. Untested in CI: it needs the pose
model and a real video.

  pip install mediapipe opencv-python
  python3 evals/tools/extract_landmarks.py evals/ground-truth/clips/squat-clean-1.y4m
  python3 evals/tools/extract_landmarks.py clips/*.y4m --model web/public/mediapipe/pose_landmarker_lite.*.task

Frames with no detected person are written as null (the core treats them as tracking loss).
"""
import argparse
import glob
import json
import os
import sys

import cv2
import mediapipe as mp
from mediapipe.tasks import python as mp_python
from mediapipe.tasks.python import vision

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", ".."))


def default_model():
    found = sorted(glob.glob(os.path.join(ROOT, "web/public/mediapipe/pose_landmarker_lite.*.task")))
    if not found:
        sys.exit("pose_landmarker_lite .task not found in web/public/mediapipe (run the web build once) or pass --model")
    return found[-1]


def extract(video_path, model_path, out_dir):
    cap = cv2.VideoCapture(video_path)
    if not cap.isOpened():
        sys.exit(f"cannot open {video_path}")
    fps = cap.get(cv2.CAP_PROP_FPS) or 30.0
    width = cap.get(cv2.CAP_PROP_FRAME_WIDTH)
    height = cap.get(cv2.CAP_PROP_FRAME_HEIGHT)
    aspect = width / height if width and height else 16 / 9
    options = vision.PoseLandmarkerOptions(
        base_options=mp_python.BaseOptions(model_asset_path=model_path),
        running_mode=vision.RunningMode.VIDEO,
        num_poses=1,
    )
    frames = []
    with vision.PoseLandmarker.create_from_options(options) as landmarker:
        i = 0
        while True:
            ok, bgr = cap.read()
            if not ok:
                break
            t_ms = round(i * 1000.0 / fps)
            image = mp.Image(image_format=mp.ImageFormat.SRGB, data=cv2.cvtColor(bgr, cv2.COLOR_BGR2RGB))
            result = landmarker.detect_for_video(image, t_ms)
            pose = result.pose_landmarks[0] if result.pose_landmarks else None
            frames.append(
                {
                    "tMs": t_ms,
                    "landmarks": [[p.x, p.y, p.z, p.visibility] for p in pose] if pose else None,
                }
            )
            i += 1
    name = os.path.splitext(os.path.basename(video_path))[0]
    os.makedirs(out_dir, exist_ok=True)
    out = os.path.join(out_dir, name + ".json")
    with open(out, "w") as f:
        json.dump(
            {
                "version": 1,
                "fps": fps,
                "aspect": aspect,
                "model": os.path.basename(model_path),
                "frames": frames,
            },
            f,
        )
    print(f"{out}: {len(frames)} frames")


if __name__ == "__main__":
    ap = argparse.ArgumentParser()
    ap.add_argument("videos", nargs="+")
    ap.add_argument("--model", default=None)
    ap.add_argument("--out", default=os.path.join(ROOT, "evals/landmarks"))
    a = ap.parse_args()
    model = a.model or default_model()
    for v in a.videos:
        extract(v, model, a.out)
