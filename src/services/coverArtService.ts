export interface CoverCandidate {
  artistName: string;
  trackName: string;
  collectionName: string;
  coverUrl: string;
  releaseYear?: number;
}

export class CoverArtService {
  /**
   * Search iTunes Search API for ultra HD cover art (1000x1000)
   */
  public static async searchCoverArt(artist: string, title: string): Promise<CoverCandidate[]> {
    const query = `${artist} ${title}`.trim();
    if (!query) return [];

    try {
      const url = `https://itunes.apple.com/search?term=${encodeURIComponent(query)}&entity=song&limit=6`;
      const response = await fetch(url);
      if (!response.ok) return [];

      const data = await response.json();
      if (!data.results || !Array.isArray(data.results)) return [];

      return data.results
        .filter((item: any) => item.artworkUrl100)
        .map((item: any) => {
          // Upgrade 100x100 thumbnail to ultra-high-res 1000x1000 master art
          const hdUrl = item.artworkUrl100.replace(/100x100bb\.(jpg|png)/i, '1000x1000bb.jpg');
          const year = item.releaseDate ? new Date(item.releaseDate).getFullYear() : undefined;
          return {
            artistName: item.artistName || artist,
            trackName: item.trackName || title,
            collectionName: item.collectionName || '',
            coverUrl: hdUrl,
            releaseYear: year,
          };
        });
    } catch (err) {
      console.warn('Cover art search failed:', err);
      return [];
    }
  }

  /**
   * Read user uploaded image file to Data URL
   */
  public static fileToDataUrl(file: File): Promise<string> {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(reader.result as string);
      reader.onerror = (err) => reject(err);
      reader.readAsDataURL(file);
    });
  }
}
