export interface ParsedAudioSpecs {
  format?: string;
  codec?: string;
  sampleRate?: number;
  bitsPerSample?: number;
  channels?: number;
  duration?: number;
  bitrate?: number;
  isLossless?: boolean;
  isHiRes?: boolean;
  title?: string;
  artist?: string;
  album?: string;
  year?: number;
  genre?: string;
  coverUrl?: string;
}

export class AudioHeaderParser {
  /**
   * Convert Uint8Array image bytes into a persistent Base64 Data URL.
   */
  public static uint8ArrayToDataUrl(bytes: Uint8Array, mimeType = 'image/jpeg'): string {
    try {
      let binary = '';
      const len = bytes.byteLength;
      const chunkSize = 8192;
      for (let i = 0; i < len; i += chunkSize) {
        const chunk = bytes.subarray(i, Math.min(i + chunkSize, len));
        binary += String.fromCharCode.apply(null, chunk as unknown as number[]);
      }
      return `data:${mimeType};base64,${btoa(binary)}`;
    } catch (e) {
      console.warn('Failed to convert uint8Array to data URL:', e);
      return '';
    }
  }

  /**
   * Parse audio specifications from an ArrayBuffer or File slice.
   */
  public static parseBuffer(buffer: ArrayBuffer, fileName = ''): ParsedAudioSpecs | null {
    if (!buffer || buffer.byteLength < 16) return null;

    const ext = fileName.split('.').pop()?.toLowerCase() || '';

    if (ext === 'flac' || this.isFlac(buffer)) {
      return this.parseFlac(buffer);
    }

    if (ext === 'wav' || this.isWav(buffer)) {
      return this.parseWav(buffer);
    }

    if (ext === 'mp3' || this.isMp3(buffer)) {
      return this.parseMp3(buffer);
    }

    if (ext === 'm4a' || ext === 'mp4' || ext === 'alac' || ext === 'aac' || this.isM4a(buffer)) {
      return this.parseM4a(buffer);
    }

    return null;
  }

  /**
   * Parse audio specifications directly from a File object.
   */
  public static async parseFile(file: File): Promise<ParsedAudioSpecs | null> {
    try {
      // Read first 128KB of the file (sufficient for FLAC STREAMINFO, Vorbis Comments, WAV fmt, MP3 ID3)
      const sliceSize = Math.min(file.size, 131072);
      const sliceBlob = file.slice(0, sliceSize);
      const arrayBuffer = await sliceBlob.arrayBuffer();
      const specs = this.parseBuffer(arrayBuffer, file.name);

      if (specs) {
        // If duration is calculated and we have file size, calculate bitrate accurately
        if (!specs.bitrate && specs.duration && specs.duration > 0 && file.size > 0) {
          specs.bitrate = Math.round((file.size * 8) / specs.duration);
        }
      }

      return specs;
    } catch (e) {
      console.warn('AudioHeaderParser failed to parse file:', file.name, e);
      return null;
    }
  }

  /**
   * Parse audio specifications from a Blob or URL (e.g. blob:http://...).
   */
  public static async parseUrl(url: string, fileName = ''): Promise<ParsedAudioSpecs | null> {
    try {
      const response = await fetch(url);
      const blob = await response.blob();
      const sliceSize = Math.min(blob.size, 131072);
      const arrayBuffer = await blob.slice(0, sliceSize).arrayBuffer();
      const specs = this.parseBuffer(arrayBuffer, fileName);

      if (specs && !specs.bitrate && specs.duration && specs.duration > 0 && blob.size > 0) {
        specs.bitrate = Math.round((blob.size * 8) / specs.duration);
      }

      return specs;
    } catch (e) {
      console.warn('AudioHeaderParser failed to parse URL:', url, e);
      return null;
    }
  }

  // ==========================================
  // FLAC Parser
  // ==========================================
  private static isFlac(buffer: ArrayBuffer): boolean {
    const view = new DataView(buffer);
    let offset = 0;
    // Check ID3v2 wrapper
    if (view.byteLength > 10 && view.getUint8(0) === 0x49 && view.getUint8(1) === 0x44 && view.getUint8(2) === 0x33) {
      const s0 = view.getUint8(6), s1 = view.getUint8(7), s2 = view.getUint8(8), s3 = view.getUint8(9);
      const id3Size = (s0 << 21) | (s1 << 14) | (s2 << 7) | s3;
      offset = 10 + id3Size;
    }

    if (view.byteLength <= offset + 4) return false;
    return (
      view.getUint8(offset) === 0x66 &&
      view.getUint8(offset + 1) === 0x4c &&
      view.getUint8(offset + 2) === 0x61 &&
      view.getUint8(offset + 3) === 0x43
    );
  }

  public static parseFlac(buffer: ArrayBuffer): ParsedAudioSpecs | null {
    try {
      const view = new DataView(buffer);
      let offset = 0;

      // Skip ID3v2 if present
      if (view.byteLength > 10 && view.getUint8(0) === 0x49 && view.getUint8(1) === 0x44 && view.getUint8(2) === 0x33) {
        const s0 = view.getUint8(6), s1 = view.getUint8(7), s2 = view.getUint8(8), s3 = view.getUint8(9);
        const id3Size = (s0 << 21) | (s1 << 14) | (s2 << 7) | s3;
        offset = 10 + id3Size;
      }

      // Check 'fLaC' marker
      if (
        view.byteLength < offset + 4 ||
        view.getUint8(offset) !== 0x66 ||
        view.getUint8(offset + 1) !== 0x4c ||
        view.getUint8(offset + 2) !== 0x61 ||
        view.getUint8(offset + 3) !== 0x43
      ) {
        return null;
      }
      offset += 4;

      let sampleRate = 0;
      let channels = 0;
      let bitsPerSample = 0;
      let duration = 0;
      let title: string | undefined;
      let artist: string | undefined;
      let album: string | undefined;
      let year: number | undefined;
      let genre: string | undefined;
      let coverUrl: string | undefined;

      // Iterate through metadata blocks
      let isLast = false;
      while (offset + 4 <= view.byteLength && !isLast) {
        const header = view.getUint8(offset);
        isLast = (header & 0x80) !== 0;
        const blockType = header & 0x7f;
        const blockLength = (view.getUint8(offset + 1) << 16) | (view.getUint8(offset + 2) << 8) | view.getUint8(offset + 3);
        offset += 4;

        if (offset + blockLength > view.byteLength) {
          // Truncated block
          break;
        }

        // BLOCK TYPE 0: STREAMINFO
        if (blockType === 0 && blockLength >= 34) {
          const streamInfoOffset = offset + 10; // Skip min/max block size & frame size
          const b18 = view.getUint8(streamInfoOffset);
          const b19 = view.getUint8(streamInfoOffset + 1);
          const b20 = view.getUint8(streamInfoOffset + 2);
          const b21 = view.getUint8(streamInfoOffset + 3);
          const b22 = view.getUint8(streamInfoOffset + 4);
          const b23 = view.getUint8(streamInfoOffset + 5);
          const b24 = view.getUint8(streamInfoOffset + 6);
          const b25 = view.getUint8(streamInfoOffset + 7);

          sampleRate = (b18 << 12) | (b19 << 4) | (b20 >> 4);
          channels = ((b20 >> 1) & 0x07) + 1;
          bitsPerSample = (((b20 & 0x01) << 4) | (b21 >> 4)) + 1;

          const hiSamples = b21 & 0x0f;
          const loSamples = b22 * 2 ** 24 + (b23 << 16) + (b24 << 8) + b25;
          const totalSamples = hiSamples * 2 ** 32 + loSamples;
          if (sampleRate > 0) {
            duration = totalSamples / sampleRate;
          }
        }

        // BLOCK TYPE 4: VORBIS_COMMENT
        else if (blockType === 4 && blockLength > 8) {
          let cOffset = offset;
          const vendorLength = view.getUint32(cOffset, true);
          cOffset += 4 + vendorLength;

          if (cOffset + 4 <= offset + blockLength) {
            const userCommentCount = view.getUint32(cOffset, true);
            cOffset += 4;

            for (let i = 0; i < userCommentCount && cOffset + 4 <= offset + blockLength; i++) {
              const commentLength = view.getUint32(cOffset, true);
              cOffset += 4;
              if (cOffset + commentLength <= offset + blockLength) {
                const commentBytes = new Uint8Array(buffer, cOffset, commentLength);
                const commentStr = new TextDecoder('utf-8').decode(commentBytes);
                cOffset += commentLength;

                const eqIdx = commentStr.indexOf('=');
                if (eqIdx > 0) {
                  const key = commentStr.substring(0, eqIdx).toUpperCase().trim();
                  const val = commentStr.substring(eqIdx + 1).trim();

                  if (key === 'TITLE' && !title) title = val;
                  else if (key === 'ARTIST' && !artist) artist = val;
                  else if (key === 'ALBUM' && !album) album = val;
                  else if ((key === 'DATE' || key === 'YEAR') && !year) {
                    const parsedYear = Number.parseInt(val, 10);
                    if (!Number.isNaN(parsedYear)) year = parsedYear;
                  } else if (key === 'GENRE' && !genre) genre = val;
                }
              } else {
                break;
              }
            }
          }
        }

        // BLOCK TYPE 6: PICTURE
        else if (blockType === 6 && blockLength > 32 && !coverUrl) {
          try {
            let pOffset = offset;
            const pictureType = view.getUint32(pOffset, false); // 3 = front cover
            pOffset += 4;

            const mimeLen = view.getUint32(pOffset, false);
            pOffset += 4;
            const mimeBytes = new Uint8Array(buffer, pOffset, mimeLen);
            const mimeType = new TextDecoder('ascii').decode(mimeBytes) || 'image/jpeg';
            pOffset += mimeLen;

            const descLen = view.getUint32(pOffset, false);
            pOffset += 4 + descLen;

            // Skip width, height, depth, colors (16 bytes)
            pOffset += 16;

            const dataLen = view.getUint32(pOffset, false);
            pOffset += 4;

            if (pOffset + dataLen <= offset + blockLength) {
              const imgBytes = new Uint8Array(buffer, pOffset, dataLen);
              coverUrl = AudioHeaderParser.uint8ArrayToDataUrl(imgBytes, mimeType);
            }
          } catch (e) {
            console.warn('Failed to parse FLAC embedded picture block:', e);
          }
        }

        offset += blockLength;
      }

      const isLossless = true;
      const isHiRes = (bitsPerSample >= 24 && sampleRate >= 48000) || sampleRate > 48000;

      return {
        format: 'FLAC',
        codec: 'FLAC',
        sampleRate,
        bitsPerSample,
        channels,
        duration,
        isLossless,
        isHiRes,
        title,
        artist,
        album,
        year,
        genre,
        coverUrl,
      };
    } catch (e) {
      console.warn('Error parsing FLAC buffer:', e);
      return null;
    }
  }

  // ==========================================
  // WAV Parser
  // ==========================================
  private static isWav(buffer: ArrayBuffer): boolean {
    if (buffer.byteLength < 12) return false;
    const view = new DataView(buffer);
    return (
      view.getUint32(0, false) === 0x52494646 && // 'RIFF'
      view.getUint32(8, false) === 0x57415645 // 'WAVE'
    );
  }

  public static parseWav(buffer: ArrayBuffer): ParsedAudioSpecs | null {
    try {
      if (!this.isWav(buffer)) return null;
      const view = new DataView(buffer);
      let offset = 12;

      let sampleRate = 0;
      let channels = 0;
      let bitsPerSample = 0;
      let audioFormat = 1;
      let duration = 0;
      let dataLength = 0;

      while (offset + 8 <= view.byteLength) {
        const chunkId = view.getUint32(offset, false);
        const chunkSize = view.getUint32(offset + 4, true);
        offset += 8;

        // 'fmt ' chunk
        if (chunkId === 0x666d7420 && chunkSize >= 16) {
          audioFormat = view.getUint16(offset, true);
          channels = view.getUint16(offset + 2, true);
          sampleRate = view.getUint32(offset + 4, true);
          // byteRate = view.getUint32(offset + 8, true);
          // blockAlign = view.getUint16(offset + 12, true);
          bitsPerSample = view.getUint16(offset + 14, true);
        }

        // 'data' chunk
        else if (chunkId === 0x64617461) {
          dataLength = chunkSize;
        }

        offset += chunkSize + (chunkSize % 2); // Word aligned
      }

      if (dataLength > 0 && sampleRate > 0 && channels > 0 && bitsPerSample > 0) {
        const bytesPerSec = sampleRate * channels * (bitsPerSample / 8);
        duration = dataLength / bytesPerSec;
      }

      const codec = audioFormat === 3 ? 'IEEE Float' : 'PCM';
      const isHiRes = (bitsPerSample >= 24 && sampleRate >= 48000) || sampleRate > 48000;

      return {
        format: 'WAV',
        codec: `WAV (${codec})`,
        sampleRate,
        bitsPerSample,
        channels,
        duration,
        isLossless: true,
        isHiRes,
      };
    } catch (e) {
      console.warn('Error parsing WAV buffer:', e);
      return null;
    }
  }

  // ==========================================
  // MP3 Parser
  // ==========================================
  private static isMp3(buffer: ArrayBuffer): boolean {
    if (buffer.byteLength < 4) return false;
    const view = new DataView(buffer);
    // Check ID3v2
    if (view.getUint8(0) === 0x49 && view.getUint8(1) === 0x44 && view.getUint8(2) === 0x33) return true;
    // Check sync word
    return view.getUint8(0) === 0xff && (view.getUint8(1) & 0xe0) === 0xe0;
  }

  public static parseMp3(buffer: ArrayBuffer): ParsedAudioSpecs | null {
    try {
      const view = new DataView(buffer);
      let offset = 0;

      // Skip ID3v2 header if present
      if (view.byteLength > 10 && view.getUint8(0) === 0x49 && view.getUint8(1) === 0x44 && view.getUint8(2) === 0x33) {
        const s0 = view.getUint8(6), s1 = view.getUint8(7), s2 = view.getUint8(8), s3 = view.getUint8(9);
        const id3Size = (s0 << 21) | (s1 << 14) | (s2 << 7) | s3;
        offset = 10 + id3Size;
      }

      // Search for first MPEG audio sync word (0xFFE or 0xFFF)
      while (offset + 4 < view.byteLength) {
        if (view.getUint8(offset) === 0xff && (view.getUint8(offset + 1) & 0xe0) === 0xe0) {
          const b1 = view.getUint8(offset + 1);
          const b2 = view.getUint8(offset + 2);
          const b3 = view.getUint8(offset + 3);

          const versionBits = (b1 >> 3) & 0x03; // 3 = MPEG-1, 2 = MPEG-2, 0 = MPEG-2.5
          const layerBits = (b1 >> 1) & 0x03; // 1 = Layer III

          if (layerBits === 1 && versionBits !== 1) {
            // Valid MP3 (Layer 3) frame
            const bitrateIdx = (b2 >> 4) & 0x0f;
            const sampleRateIdx = (b2 >> 2) & 0x03;
            const channelMode = (b3 >> 6) & 0x03;

            // Bitrate tables for Layer 3 (kbps)
            const mpeg1Bitrates = [0, 32, 40, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320];
            const mpeg2Bitrates = [0, 8, 16, 24, 32, 40, 48, 56, 64, 80, 96, 112, 128, 144, 160];
            const kbps = versionBits === 3 ? mpeg1Bitrates[bitrateIdx] || 128 : mpeg2Bitrates[bitrateIdx] || 128;

            // Sample rate table (Hz)
            const sampleRatesMpeg1 = [44100, 48000, 32000];
            const sampleRatesMpeg2 = [22050, 24000, 16000];
            const sampleRatesMpeg25 = [11025, 12000, 8000];
            const sampleRate =
              versionBits === 3
                ? sampleRatesMpeg1[sampleRateIdx] || 44100
                : versionBits === 2
                ? sampleRatesMpeg2[sampleRateIdx] || 22050
                : sampleRatesMpeg25[sampleRateIdx] || 11025;

            const channels = channelMode === 3 ? 1 : 2;

            return {
              format: 'MP3',
              codec: versionBits === 3 ? 'MPEG-1 Layer 3' : 'MPEG-2 Layer 3',
              sampleRate,
              bitsPerSample: 0,
              channels,
              bitrate: kbps * 1000,
              isLossless: false,
              isHiRes: false,
            };
          }
        }
        offset++;
      }

      return {
        format: 'MP3',
        codec: 'MPEG Layer 3',
        sampleRate: 0,
        bitsPerSample: 0,
        channels: 0,
        isLossless: false,
        isHiRes: false,
      };
    } catch (e) {
      console.warn('Error parsing MP3 buffer:', e);
      return null;
    }
  }

  // ==========================================
  // M4A / MP4 / ALAC Parser
  // ==========================================
  private static isM4a(buffer: ArrayBuffer): boolean {
    if (buffer.byteLength < 12) return false;
    const view = new DataView(buffer);
    // Box type at offset 4 must be 'ftyp'
    const isFtyp =
      view.getUint8(4) === 0x66 && // 'f'
      view.getUint8(5) === 0x74 && // 't'
      view.getUint8(6) === 0x79 && // 'y'
      view.getUint8(7) === 0x70;   // 'p'
    if (!isFtyp) return false;

    const brand = String.fromCharCode(
      view.getUint8(8),
      view.getUint8(9),
      view.getUint8(10),
      view.getUint8(11)
    ).toLowerCase();

    return (
      brand.includes('m4a') ||
      brand.includes('mp4') ||
      brand.includes('isom') ||
      brand.includes('dash') ||
      brand.includes('m4b') ||
      brand.includes('qt')
    );
  }

  public static parseM4a(buffer: ArrayBuffer): ParsedAudioSpecs | null {
    try {
      const view = new DataView(buffer);
      const len = view.byteLength;
      let duration = 0;
      let sampleRate = 0;
      let channels = 0;
      let bitsPerSample = 0;
      let isLossless = false;
      let format = 'M4A';
      let codec = 'AAC';
      let title: string | undefined;
      let artist: string | undefined;
      let album: string | undefined;
      let year: number | undefined;
      let coverUrl: string | undefined;

      // Scan for mvhd atom for duration
      let offset = 0;
      while (offset + 8 <= len) {
        // Check for 'mvhd'
        if (
          view.getUint8(offset) === 0x6d && // 'm'
          view.getUint8(offset + 1) === 0x76 && // 'v'
          view.getUint8(offset + 2) === 0x68 && // 'h'
          view.getUint8(offset + 3) === 0x64    // 'd'
        ) {
          const version = view.getUint8(offset + 4);
          let timescale = 0;
          let durationUnits = 0;
          if (version === 1 && offset + 32 <= len) {
            timescale = view.getUint32(offset + 24);
            durationUnits = view.getUint32(offset + 32);
          } else if (version === 0 && offset + 24 <= len) {
            timescale = view.getUint32(offset + 16);
            durationUnits = view.getUint32(offset + 20);
          }
          if (timescale > 0 && durationUnits > 0) {
            duration = Math.round((durationUnits / timescale) * 10) / 10;
          }
          break;
        }
        offset++;
      }

      // Check for 'alac' vs 'mp4a'
      offset = 0;
      while (offset + 4 <= len) {
        if (
          view.getUint8(offset) === 0x61 &&
          view.getUint8(offset + 1) === 0x6c &&
          view.getUint8(offset + 2) === 0x61 &&
          view.getUint8(offset + 3) === 0x63 // 'alac'
        ) {
          isLossless = true;
          format = 'ALAC';
          codec = 'Apple Lossless';
          if (offset + 36 <= len) {
            channels = view.getUint16(offset + 20) || 0;
            bitsPerSample = view.getUint16(offset + 22) || 0;
            const sr = view.getUint32(offset + 26);
            if (sr >= 8000 && sr <= 384000) sampleRate = sr;
          }
          break;
        } else if (
          view.getUint8(offset) === 0x6d &&
          view.getUint8(offset + 1) === 0x70 &&
          view.getUint8(offset + 2) === 0x34 &&
          view.getUint8(offset + 3) === 0x61 // 'mp4a'
        ) {
          format = 'M4A';
          codec = 'AAC';
          if (offset + 36 <= len) {
            channels = view.getUint16(offset + 20) || 0;
            bitsPerSample = view.getUint16(offset + 22) || 0;
            const srHigh = view.getUint16(offset + 26);
            if (srHigh >= 8000 && srHigh <= 192000) sampleRate = srHigh;
          }
          break;
        }
        offset++;
      }

      // Quick scan for iTunes metadata atoms
      const parseAtomText = (atomTag: number[]): string | undefined => {
        let p = 0;
        while (p + 16 <= len) {
          if (
            view.getUint8(p) === atomTag[0] &&
            view.getUint8(p + 1) === atomTag[1] &&
            view.getUint8(p + 2) === atomTag[2] &&
            view.getUint8(p + 3) === atomTag[3]
          ) {
            for (let d = p; d < Math.min(len - 12, p + 256); d++) {
              if (
                view.getUint8(d) === 0x64 &&
                view.getUint8(d + 1) === 0x61 &&
                view.getUint8(d + 2) === 0x74 &&
                view.getUint8(d + 3) === 0x61 // 'data'
              ) {
                const dataSize = view.getUint32(d - 4);
                const textLen = Math.max(0, dataSize - 16);
                if (textLen > 0 && d + 12 + textLen <= len) {
                  const bytes = new Uint8Array(buffer, d + 12, textLen);
                  try {
                    return new TextDecoder('utf-8').decode(bytes).trim();
                  } catch {}
                }
              }
            }
          }
          p++;
        }
        return undefined;
      };

      title = parseAtomText([0xa9, 0x6e, 0x61, 0x6d]); // ©nam
      artist = parseAtomText([0xa9, 0x41, 0x52, 0x54]); // ©ART
      album = parseAtomText([0xa9, 0x61, 0x6c, 0x62]); // ©alb

      const isHiRes = (bitsPerSample >= 24 && sampleRate >= 48000) || sampleRate > 48000;

      return {
        format,
        codec,
        sampleRate,
        bitsPerSample,
        channels,
        duration,
        isLossless,
        isHiRes,
        title,
        artist,
        album,
        year,
        coverUrl,
      };
    } catch (e) {
      console.warn('Error parsing M4A buffer:', e);
      return null;
    }
  }
}
