import animeArt from '../assets/images/cat_anime_1797683801608.jpg';
import moviesArt from '../assets/images/cat_movies_1797683802439.jpg';
import webSeriesArt from '../assets/images/cat_webseries_1797683802467.jpg';
import kDramaArt from '../assets/images/cat_kdrama_1797683803648.jpg';
import studioHeroArt from '../assets/images/studio_hero_1797683800953.jpg';
import type { ContentCategory } from '../../shared/types.ts';

export const CATEGORY_ART: Record<ContentCategory, string> = {
  anime: animeArt,
  movies: moviesArt,
  web_series: webSeriesArt,
  k_drama: kDramaArt,
};

export const STUDIO_HERO_ART = studioHeroArt;
