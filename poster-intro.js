const livingPosterIntro = {
  duration: 1500,
  draw(scene, time) {
    const progress = Math.max(0, Math.min(1, (time - 290) / 1020));
    const transition = progress * progress * (3 - 2 * progress);
    scene.base(transition);
    scene.words(time / 930, 1 - transition);
  },
};
