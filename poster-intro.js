const livingPosterHold = 500;

const livingPosterIntro = {
  duration: 1500 + livingPosterHold,
  draw(scene, time) {
    const elapsed = Math.max(0, time - livingPosterHold);
    const progress = Math.max(0, Math.min(1, (elapsed - 290) / 1020));
    const transition = progress * progress * (3 - 2 * progress);
    scene.base(transition);
    scene.words(time / 930, 1 - transition);
  },
};
