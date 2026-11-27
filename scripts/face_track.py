"""Per-frame face boxes for FrameForge. Run isolated: python -I face_track.py <video> <face_landmarker.task>

Prints JSON {width, height, fps, frames: [[cx, cy, w, h] | null, ...]} with coordinates normalised to 0..1.
Exit 3 when mediapipe / OpenCV are not installed in this interpreter.
"""
import json
import sys

try:
    import cv2
    import mediapipe as mp
except ImportError as err:
    print(f"mediapipe is not installed for {sys.executable} (missing module: {err.name}); run: pip install mediapipe", file=sys.stderr)
    sys.exit(3)

video, model = sys.argv[1], sys.argv[2]
vision = mp.tasks.vision
options = vision.FaceLandmarkerOptions(
    base_options=mp.tasks.BaseOptions(model_asset_path=model),
    running_mode=vision.RunningMode.VIDEO,
    num_faces=1,
)
cap = cv2.VideoCapture(video)
if not cap.isOpened():
    print(f"cannot open video: {video}", file=sys.stderr)
    sys.exit(2)
fps = cap.get(cv2.CAP_PROP_FPS) or 30.0
width = int(cap.get(cv2.CAP_PROP_FRAME_WIDTH))
height = int(cap.get(cv2.CAP_PROP_FRAME_HEIGHT))

frames = []
with vision.FaceLandmarker.create_from_options(options) as landmarker:
    index = 0
    while True:
        ok, bgr = cap.read()
        if not ok:
            break
        image = mp.Image(image_format=mp.ImageFormat.SRGB, data=cv2.cvtColor(bgr, cv2.COLOR_BGR2RGB))
        result = landmarker.detect_for_video(image, int(index * 1000 / fps))
        if result.face_landmarks:
            xs = [p.x for p in result.face_landmarks[0]]
            ys = [p.y for p in result.face_landmarks[0]]
            x0, x1, y0, y1 = min(xs), max(xs), min(ys), max(ys)
            frames.append([round((x0 + x1) / 2, 5), round((y0 + y1) / 2, 5), round(x1 - x0, 5), round(y1 - y0, 5)])
        else:
            frames.append(None)
        index += 1

print(json.dumps({"width": width, "height": height, "fps": fps, "frames": frames}))
