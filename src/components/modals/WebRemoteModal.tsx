import React, { useCallback, useEffect, useMemo, useState } from 'react';
import qrcode from 'qrcode-generator';
import { X, Smartphone, Wifi, Copy, Check, ExternalLink, RefreshCw, Trash2, MonitorSmartphone } from 'lucide-react';
import type { WebRemoteState } from '../../types';

interface WebRemoteModalProps {
  isOpen: boolean;
  onClose: () => void;
}

const POLL_MS = 2000;

/** QR drawn locally, so the pairing link never leaves this computer. */
const QrCode: React.FC<{ value: string }> = ({ value }) => {
  const { size, path } = useMemo(() => {
    const qr = qrcode(0, 'M');
    qr.addData(value);
    qr.make();
    const count = qr.getModuleCount();
    let d = '';
    for (let row = 0; row < count; row++) {
      for (let col = 0; col < count; col++) {
        if (qr.isDark(row, col)) d += `M${col} ${row}h1v1h-1z`;
      }
    }
    return { size: count, path: d };
  }, [value]);

  return (
    <svg
      viewBox={`-2 -2 ${size + 4} ${size + 4}`}
      role="img"
      aria-label="Mã QR kết nối điều khiển từ xa"
      className="w-full h-full rounded-lg"
      shapeRendering="crispEdges"
    >
      <rect x={-2} y={-2} width={size + 4} height={size + 4} fill="#ffffff" />
      <path d={path} fill="#09090b" />
    </svg>
  );
};

function formatWhen(timestamp: number | null): string {
  if (!timestamp) return 'chưa hoạt động';
  const minutes = Math.round((Date.now() - timestamp) / 60000);
  if (minutes < 1) return 'vừa xong';
  if (minutes < 60) return `${minutes} phút trước`;
  const hours = Math.round(minutes / 60);
  return hours < 24 ? `${hours} giờ trước` : `${Math.round(hours / 24)} ngày trước`;
}

export const WebRemoteModal: React.FC<WebRemoteModalProps> = ({ isOpen, onClose }) => {
  const api = window.electronAPI;
  const [state, setState] = useState<WebRemoteState | null>(null);
  const [isBusy, setIsBusy] = useState(false);
  const [copied, setCopied] = useState(false);

  const refresh = useCallback(async () => {
    const next = await api?.getWebRemoteState?.();
    if (next) setState(next);
  }, [api]);

  // Only the view polls; the remote itself keeps running when this dialog is closed.
  useEffect(() => {
    if (!isOpen) return;
    void refresh();
    const timer = window.setInterval(() => void refresh(), POLL_MS);
    return () => window.clearInterval(timer);
  }, [isOpen, refresh]);

  if (!isOpen) return null;

  const run = async (action: () => Promise<WebRemoteState | null | undefined> | undefined) => {
    setIsBusy(true);
    try {
      const next = await action();
      if (next) setState(next);
    } finally {
      setIsBusy(false);
    }
  };

  const handleCopy = () => {
    if (!state) return;
    void navigator.clipboard.writeText(state.pairUrl ?? state.url);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };

  const supported = Boolean(api?.getWebRemoteState);
  const running = Boolean(state?.running && state.pairUrl);

  return (
    <div role="dialog" aria-modal="true" aria-label="Điều khiển từ xa" tabIndex={-1} className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 backdrop-blur-md p-4 animate-in fade-in duration-200 select-none">
      <div className="w-full max-w-md max-h-[92vh] overflow-y-auto bg-zinc-950 border border-white/10 rounded-3xl shadow-2xl p-6 flex flex-col items-center text-center">
        {/* Header */}
        <div className="w-full flex items-center justify-between pb-3 border-b border-white/5">
          <div className="flex items-center gap-2">
            <div className="p-1.5 rounded-xl bg-rose-500/20 text-rose-400">
              <Smartphone size={16} />
            </div>
            <span className="font-bold text-sm text-white">Điều khiển từ xa (Web Remote)</span>
          </div>
          <button
            onClick={onClose}
            aria-label="Đóng"
            className="p-1 rounded-lg text-zinc-400 hover:text-white hover:bg-white/10 transition-colors"
          >
            <X size={16} />
          </button>
        </div>

        {!supported && (
          <p className="my-8 text-xs text-zinc-400 leading-relaxed">
            Điều khiển từ xa chỉ có trong bản cài đặt trên máy tính.
          </p>
        )}

        {supported && (
          <>
            {/* On / off switch */}
            <div className="w-full flex items-center justify-between gap-4 my-4 p-3 rounded-2xl bg-zinc-900/70 border border-white/5 text-left">
              <div>
                <h5 className="text-xs font-bold text-white">Cho phép điều khiển từ xa</h5>
                <p className="text-[11px] text-zinc-400 mt-0.5 leading-relaxed">
                  Khi bật, điện thoại đã ghép đôi điều khiển được kể cả khi đóng cửa sổ này.
                </p>
              </div>
              <label className="relative inline-flex items-center cursor-pointer shrink-0">
                <input
                  type="checkbox"
                  checked={Boolean(state?.enabled)}
                  disabled={isBusy || !state}
                  onChange={(e) => void run(() => api?.setWebRemoteEnabled?.(e.target.checked))}
                  className="sr-only peer"
                  aria-label="Cho phép điều khiển từ xa"
                />
                <div className="w-11 h-6 bg-zinc-800 peer-focus-visible:ring-2 peer-focus-visible:ring-rose-400 rounded-full peer peer-checked:after:translate-x-full peer-checked:after:border-white after:content-[''] after:absolute after:top-[2px] after:left-[2px] after:bg-white after:border-zinc-300 after:border after:rounded-full after:h-5 after:w-5 after:transition-all peer-checked:bg-rose-500 peer-disabled:opacity-50" />
              </label>
            </div>

            {state?.enabled && !running && (
              <p className="my-6 text-xs text-zinc-400" role="status">Đang khởi động…</p>
            )}

            {running && state && (
              <>
                {/* QR Code */}
                <div className="p-3 rounded-2xl bg-zinc-900/80 border border-white/10 shadow-inner flex flex-col items-center">
                  <div className="w-52 h-52 rounded-xl overflow-hidden bg-white p-1">
                    <QrCode value={state.pairUrl!} />
                  </div>
                  <span className="text-[11px] text-zinc-400 mt-2 flex items-center gap-1">
                    <Wifi size={12} className="text-emerald-400" />
                    Cùng mạng Wi-Fi với máy tính
                  </span>
                </div>

                <h4 className="font-bold text-sm text-white mt-4 mb-1">Quét mã bằng Camera hoặc Zalo</h4>
                <p className="text-xs text-zinc-400 leading-relaxed max-w-xs mb-3">
                  Quét xong là điều khiển được ngay, không cần nhập mã. Điện thoại được nhớ lại cho những lần sau.
                </p>

                <div className="w-full flex items-center justify-between gap-2 p-2.5 rounded-xl bg-zinc-900 border border-white/10 text-xs">
                  <span className="font-mono text-zinc-300 truncate text-left pl-1">{state.url}</span>
                  <div className="flex items-center gap-1 shrink-0">
                    <button
                      onClick={handleCopy}
                      className="p-1.5 rounded-lg bg-white/10 hover:bg-white/15 text-white transition-colors"
                      title="Sao chép liên kết ghép đôi"
                      aria-label="Sao chép liên kết ghép đôi"
                    >
                      {copied ? <Check size={14} className="text-emerald-400" /> : <Copy size={14} />}
                    </button>
                    <a
                      href={state.pairUrl!}
                      target="_blank"
                      rel="noreferrer"
                      className="p-1.5 rounded-lg bg-white/10 hover:bg-white/15 text-white transition-colors"
                      title="Mở trên trình duyệt"
                      aria-label="Mở trên trình duyệt"
                    >
                      <ExternalLink size={14} />
                    </a>
                  </div>
                </div>

                <div className="w-full mt-3 rounded-xl border border-rose-500/20 bg-rose-500/10 px-4 py-2.5">
                  <p className="text-[10px] uppercase tracking-wider text-zinc-400">Hoặc nhập mã trên điện thoại</p>
                  <p className="mt-1 font-mono text-xl font-bold tracking-[0.35em] text-rose-300">{state.pairingCode}</p>
                </div>

                <button
                  onClick={() => void run(() => api?.rotateWebRemotePairing?.())}
                  disabled={isBusy}
                  className="mt-3 flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-white/5 hover:bg-white/10 text-[11px] text-zinc-400 hover:text-white transition-colors disabled:opacity-50"
                  title="Mã QR và mã số cũ sẽ không dùng được nữa; điện thoại đã ghép vẫn điều khiển bình thường"
                >
                  <RefreshCw size={12} />
                  <span>Tạo mã QR mới</span>
                </button>
              </>
            )}

            {/* Paired devices */}
            {state && state.devices.length > 0 && (
              <div className="w-full mt-5 pt-4 border-t border-white/5 text-left">
                <div className="flex items-center justify-between mb-2">
                  <h5 className="text-xs font-bold text-white flex items-center gap-1.5">
                    <MonitorSmartphone size={14} className="text-zinc-400" />
                    <span>Thiết bị đã ghép đôi ({state.devices.length})</span>
                  </h5>
                  <button
                    onClick={() => {
                      if (window.confirm('Ngắt kết nối tất cả điện thoại? Chúng sẽ phải quét lại mã QR.')) {
                        void run(() => api?.revokeWebRemoteDevice?.('all'));
                      }
                    }}
                    className="text-[11px] text-zinc-500 hover:text-rose-400 transition-colors"
                  >
                    Ngắt tất cả
                  </button>
                </div>
                <ul className="space-y-1.5">
                  {state.devices.map((device) => (
                    <li key={device.id} className="flex items-center justify-between gap-3 p-2.5 rounded-xl bg-zinc-900/60 border border-white/5">
                      <div className="min-w-0">
                        <p className="text-xs font-semibold text-white truncate flex items-center gap-1.5">
                          <span
                            className={`w-1.5 h-1.5 rounded-full shrink-0 ${device.online ? 'bg-emerald-400' : 'bg-zinc-600'}`}
                            aria-hidden="true"
                          />
                          <span className="truncate">{device.name}</span>
                          <span className="sr-only">{device.online ? ' đang kết nối' : ' không kết nối'}</span>
                        </p>
                        <p className="text-[10px] text-zinc-500 mt-0.5">
                          {device.online ? 'Đang kết nối' : `Hoạt động ${formatWhen(device.lastSeen)}`} • ghép đôi {new Date(device.pairedAt).toLocaleDateString('vi-VN')}
                        </p>
                      </div>
                      <button
                        onClick={() => void run(() => api?.revokeWebRemoteDevice?.(device.id))}
                        disabled={isBusy}
                        className="p-1.5 rounded-lg text-zinc-500 hover:text-rose-400 hover:bg-white/5 transition-colors disabled:opacity-50"
                        title="Ngắt thiết bị này"
                        aria-label={`Ngắt ${device.name}`}
                      >
                        <Trash2 size={14} />
                      </button>
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </>
        )}
      </div>
    </div>
  );
};
