"""Run one isolated Studio request using the installed paper trainer and codec."""
import argparse
import base64
import contextlib
import io
import json
from pathlib import Path
import sys

STEPS = 5100
# Leave the last frame for Studio's exact render of the packed model.
CAPTURES = {round(4900 * (i / 38) ** 2) for i in range(39)}


def emit(**event) -> None:
    print(json.dumps(event), file=sys.__stdout__, flush=True)


def train(root: Path, width: int, height: int, count: int, rich: bool) -> None:
    import numpy as np
    import torch
    import yaml
    from PIL import Image
    from scripts.fit_image import recipe
    from scripts import image_compression_stable as fit
    from scripts.image_compression_allocation import prune_model
    from scripts.image_compression_precision import encode, cuda_codes, PROFILES

    if not torch.cuda.is_available():
        raise RuntimeError("This launcher needs an allocated NVIDIA GPU.")
    png = root / "input.png"
    Image.frombytes("RGBA", (width, height), (root / "pixels").read_bytes()).convert("RGB").save(png)
    job, protocol = recipe(png, "rich" if rich else "flat", "prune", count,
                           2 * count, STEPS, "l1_ssim", 123)
    config = yaml.safe_load((fit.ROOT / "image-gs/cfgs/default.yaml").read_text())
    config.update(seed=protocol["seed"], device="cuda:0", input_path=png.name,
                  data_root=str(root), log_dir=str(root / "native"),
                  num_gaussians=job["initial_count"], max_steps=STEPS, quantize=True,
                  disable_lr_schedule=True, disable_prog_optim=True, save_image_format="png",
                  post_min_steps=0, scale_lr=0.01, l1_loss_ratio=1.0, l2_loss_ratio=0.0,
                  ssim_loss_ratio=0.1)

    class StudioModel(fit.StableImageGS):
        def _sample_pos(self, prob):
            # A constant image or sparse line drawing may have too few edge pixels.
            if not np.isfinite(prob).all() or np.count_nonzero(prob) < self.num_gaussians:
                prob = None
            return super()._sample_pos(prob)

    model = StudioModel(argparse.Namespace(**config), method="hexel", rich=rich)
    model.total_num_gaussians = count
    for step in range(1, STEPS + 1):
        model.step = step
        if step == protocol["anneal_step"]:
            for group in model.optimizer.param_groups:
                group["lr"] *= 0.1
        model.optimizer.zero_grad(set_to_none=True)
        image, _ = model.forward(model.img_h, model.img_w, model.tile_bounds)
        if step - 1 in CAPTURES:
            rgba = image.detach().clamp(0, 1).mul(255).round().byte().permute(1, 2, 0).cpu().numpy()
            preview = Image.fromarray(rgba)
            preview.thumbnail((448, 448), Image.Resampling.LANCZOS)
            stream = io.BytesIO()
            preview.save(stream, format="PNG", compress_level=1)
            emit(frame=base64.b64encode(stream.getvalue()).decode(), count=model.num_gaussians)
        model._get_total_loss(image)
        model.total_loss.backward()
        model.optimizer.step()
        target = job["prune_schedule"].get(str(step))
        if target is not None and target < model.num_gaussians:
            prune_model(model, target)
        if step % 50 == 0:
            emit(step=step, steps=STEPS)
    if model.num_gaussians != count:
        raise RuntimeError("Unexpected final primitive count")
    fields = {k: v.detach().cpu().numpy() for k, v in fit.storage_parameters(model).items()}
    profile = PROFILES["mixed14" if rich else "balanced"]
    dest = root / "result.hxm"
    encode(dest, fields, width=width, height=height, rich=rich, field_bits=profile,
           quantized=cuda_codes(fields, profile))
    emit(hxm=base64.b64encode(dest.read_bytes()).decode())


if __name__ == "__main__":
    # Separate interpreter per fit. Keep library output out of the JSON stream.
    sys.path.insert(0, str(Path.cwd()))
    with contextlib.redirect_stdout(sys.stderr):
        train(Path(sys.argv[1]), *map(int, sys.argv[2:5]), sys.argv[5] == "1")
