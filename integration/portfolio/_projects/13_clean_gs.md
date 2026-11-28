---
layout: page
title: CleanGS
permalink: /projects/clean-gs/
description: Pareto-guided post-hoc cleanup of 3D Gaussian Splatting scenes, without retraining.
img: assets/img/clean-gs.svg
importance: 13
category: research
github: https://github.com/smlab-niser/clean-gs
demo: https://w-ok-e.github.io/clean-gs/
---

**Jyotirmaya Shivottam · Om Kumar · Subhankar Mishra**

[Open demo](https://w-ok-e.github.io/clean-gs/) · [Paper](https://arxiv.org/abs/2601.00913) · [Code](https://github.com/smlab-niser/clean-gs)

CleanGS removes clutter from a pretrained Gaussian scene without retraining.
It selects three views from a Pareto front balancing mask reliability and camera
diversity, then retains Gaussians supported by the target masks in at least two
selected views. Retained geometry, opacity and appearance stay unchanged.

The interactive project page runs selection, projection, mask voting and PLY
export in the browser. It also includes the authors' BibTeX citation.
