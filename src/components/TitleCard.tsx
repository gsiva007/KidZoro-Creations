import { useState } from 'react';
import { ExternalLink, Film } from 'lucide-react';
import type { MediaItem } from '../../shared/types.ts';

interface TitleCardProps {
  item: MediaItem;
  rank?: number;
  selected?: boolean;
  onSelect: (item: MediaItem) => void;
  onViewDetails?: (item: MediaItem) => void;
}

export function TitleCard({ item, rank, selected = false, onSelect, onViewDetails }: TitleCardProps) {
  const [imgError, setImgError] = useState(false);

  return (
    <article
      className={`group flex flex-col rounded-xl border overflow-hidden transition-all duration-200 bg-[#15182A]/90 ${
        selected
          ? 'border-[#8B5CF6] ring-1 ring-[#8B5CF6]/40'
          : 'border-slate-800/80 hover:border-slate-600/80'
      }`}
    >
      <div
        onClick={() => onViewDetails?.(item)}
        className={`relative aspect-[3/4] w-full bg-[#101322] overflow-hidden ${
          onViewDetails ? 'cursor-pointer' : ''
        }`}
      >
        {item.posterUrl && !imgError ? (
          <img
            src={item.posterUrl}
            alt={item.title}
            referrerPolicy="no-referrer"
            loading="lazy"
            onError={() => setImgError(true)}
            className="w-full h-full object-cover transition-transform duration-300 group-hover:scale-[1.03]"
          />
        ) : (
          <div className="w-full h-full flex flex-col justify-between p-4 bg-gradient-to-br from-[#1d2140] via-[#12162a] to-[#080A12]">
            <div className="flex items-center justify-between gap-2">
              <Film className="w-5 h-5 text-[#8B5CF6]/80" />
              <span className="text-[10px] font-medium uppercase tracking-wider text-[#9CA3AF]">
                {item.releaseYear || 'Current'}
              </span>
            </div>
            <div>
              <p className="font-display text-lg font-bold text-[#F8FAFC] leading-snug line-clamp-4">
                {item.title}
              </p>
              {item.popularityLabel && (
                <p className="text-[11px] text-[#3B82F6] mt-2 line-clamp-2">
                  {item.popularityLabel}
                </p>
              )}
            </div>
          </div>
        )}

        <div className="absolute inset-0 bg-gradient-to-t from-[#15182A] via-transparent to-black/25 pointer-events-none" />

        {typeof rank === 'number' && (
          <span className="absolute top-2.5 left-2.5 font-mono text-xs font-semibold text-[#F8FAFC] bg-black/75 px-2 py-0.5 rounded-md tabular-nums">
            #{String(rank).padStart(2, '0')}
          </span>
        )}
      </div>

      <div className="flex-1 flex flex-col p-4 gap-2">
        <div className="flex items-start justify-between gap-2">
          <h3
            onClick={() => onViewDetails?.(item)}
            className={`text-sm font-semibold text-[#F8FAFC] line-clamp-1 leading-snug ${
              onViewDetails ? 'cursor-pointer hover:text-[#8B5CF6] transition-colors' : ''
            }`}
            title={item.title}
          >
            {item.title}
          </h3>
        </div>

        <div className="flex items-center flex-wrap gap-x-1.5 text-xs text-[#9CA3AF] tabular-nums">
          <span>{item.releaseYear || 'TBA'}</span>
          {item.rating !== null && (
            <>
              <span aria-hidden="true">·</span>
              <span className="text-amber-300/90">{item.rating.toFixed(1)}/10</span>
            </>
          )}
          {(item.source === 'jikan' || item.source === 'anilist') && item.popularity !== null && (
            <>
              <span aria-hidden="true">·</span>
              <span>{(item.popularity / 1000).toFixed(0)}k fans</span>
            </>
          )}
          {item.source === 'itunes' && item.popularityLabel && (
            <>
              <span aria-hidden="true">·</span>
              <span>{item.popularityLabel.replace('iTunes US ', '')}</span>
            </>
          )}
          {item.source === 'tvmaze' && item.popularity !== null && (
            <>
              <span aria-hidden="true">·</span>
              <span>Wt {item.popularity}</span>
            </>
          )}
        </div>

        {item.genres && item.genres.length > 0 && (
          <p className="text-[11px] text-[#9CA3AF]/80 line-clamp-1">{item.genres.slice(0, 3).join(' · ')}</p>
        )}

        <p className="text-xs text-[#9CA3AF] line-clamp-2 leading-relaxed flex-1">
          {item.overview || 'No description provided yet.'}
        </p>

        <div className="flex items-center justify-between gap-2 pt-1 text-[11px]">
          <span
            className={
              item.verified ||
              ['jikan', 'anilist', 'itunes', 'tvmaze', 'imdb_suggest'].includes(item.source)
                ? 'text-emerald-400'
                : 'text-[#9CA3AF]'
            }
          >
            {item.source === 'jikan'
              ? 'Jikan (MAL)'
              : item.source === 'anilist'
              ? 'AniList'
              : item.source === 'itunes'
              ? 'iTunes Public'
              : item.source === 'tvmaze'
              ? item.category === 'k_drama'
                ? 'TVmaze (KR)'
                : 'TVmaze'
              : item.source === 'imdb_suggest'
              ? 'IMDb Suggest'
              : item.verified
              ? 'Verified Source'
              : 'AI Discovery'}
          </span>
          {item.sourceUrl && (
            <a
              href={item.sourceUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1 text-[#3B82F6] hover:text-blue-300 transition-colors whitespace-nowrap"
            >
              <span>Source</span>
              <ExternalLink className="w-3 h-3" />
            </a>
          )}
        </div>

        <button
          type="button"
          onClick={() => onSelect(item)}
          className={`mt-1 w-full py-2 px-3 rounded-lg text-xs font-medium transition-colors whitespace-nowrap cursor-pointer ${
            selected
              ? 'bg-[#8B5CF6] text-white'
              : 'bg-[#101322] hover:bg-[#8B5CF6] text-[#F8FAFC] border border-slate-700/80 hover:border-[#8B5CF6]'
          }`}
        >
          {selected ? 'Selected' : 'Select Title'}
        </button>
      </div>
    </article>
  );
}
