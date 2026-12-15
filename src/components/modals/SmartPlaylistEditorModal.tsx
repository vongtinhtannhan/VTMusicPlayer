import React, { useState } from 'react';
import { Plus, Trash2, X } from 'lucide-react';
import {
  FIELD_OPS, type CustomSmartPlaylist, type SmartField, type SmartOp, type SmartRule, type SmartSort,
} from '../../services/smartRules';
import { useSmartPlaylistStore } from '../../stores/useSmartPlaylistStore';

const FIELD_LABEL: Record<SmartField, string> = {
  rating: 'Số sao', genre: 'Thể loại', year: 'Năm', artist: 'Nghệ sĩ', album: 'Album', title: 'Tiêu đề',
  plays: 'Lượt nghe', favorite: 'Yêu thích', quality: 'Chất lượng', dateAdded: 'Ngày thêm', duration: 'Thời lượng (phút)',
};
const OP_LABEL: Record<SmartOp, string> = {
  eq: 'bằng', neq: 'khác', gte: '≥', lte: '≤', contains: 'chứa', notContains: 'không chứa', is: 'là', withinDays: 'trong vòng (ngày)',
};
const SORT_LABEL: Record<SmartSort, string> = {
  none: 'Thứ tự thư viện', rating: 'Số sao cao nhất', plays: 'Nghe nhiều nhất', dateAdded: 'Mới thêm nhất', title: 'Tiêu đề A–Z', random: 'Ngẫu nhiên',
};
const NUMERIC: SmartField[] = ['rating', 'year', 'plays', 'dateAdded', 'duration'];

const defaultValue = (field: SmartField): SmartRule['value'] =>
  field === 'favorite' ? true : field === 'quality' ? 'lossless' : field === 'rating' ? 4 : NUMERIC.includes(field) ? 1 : '';

const makeRule = (field: SmartField): SmartRule => ({ field, op: FIELD_OPS[field][0], value: defaultValue(field) });

interface Props {
  initial?: CustomSmartPlaylist;
  onClose: () => void;
  onSaved: (playlist: CustomSmartPlaylist) => void;
}

export const SmartPlaylistEditorModal: React.FC<Props> = ({ initial, onClose, onSaved }) => {
  const save = useSmartPlaylistStore((s) => s.save);
  const [name, setName] = useState(initial?.name ?? '');
  const [match, setMatch] = useState<'all' | 'any'>(initial?.match ?? 'all');
  const [rules, setRules] = useState<SmartRule[]>(initial?.rules.length ? initial.rules : [makeRule('rating')]);
  const [sort, setSort] = useState<SmartSort>(initial?.sort ?? 'rating');
  const [limit, setLimit] = useState(initial?.limit ?? 0);

  const patch = (index: number, next: Partial<SmartRule>) =>
    setRules((list) => list.map((rule, i) => (i === index ? { ...rule, ...next } : rule)));
  const changeField = (index: number, field: SmartField) => setRules((list) => list.map((rule, i) => (i === index ? makeRule(field) : rule)));

  const submit = () => {
    onSaved(save({ id: initial?.id, name: name || 'Smart playlist', match, rules, sort, limit }));
    onClose();
  };

  const input = 'bg-zinc-900 border border-white/10 rounded-lg px-2 py-1.5 text-xs text-white focus:outline-none focus:border-rose-500/50';

  return (
    <div role="dialog" aria-modal="true" aria-label="Smart playlist" className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 backdrop-blur-md p-4">
      <div className="w-full max-w-xl bg-zinc-950 border border-white/10 rounded-3xl shadow-2xl p-6 max-h-[92vh] overflow-y-auto space-y-4">
        <div className="flex items-center justify-between">
          <h3 className="font-bold text-base text-white">{initial ? 'Sửa smart playlist' : 'Tạo smart playlist'}</h3>
          <button onClick={onClose} aria-label="Đóng" className="p-1.5 rounded-lg text-zinc-400 hover:text-white hover:bg-white/10"><X size={18} /></button>
        </div>

        <input value={name} onChange={(e) => setName(e.target.value)} maxLength={80} placeholder="Tên smart playlist, ví dụ: Rock 4★ trở lên"
          className={`${input} w-full`} aria-label="Tên smart playlist" />

        <div className="flex items-center gap-2 text-xs text-zinc-400">
          <span>Bài hát khớp</span>
          <select value={match} onChange={(e) => setMatch(e.target.value as 'all' | 'any')} className={input} aria-label="Kiểu khớp">
            <option value="all">tất cả</option>
            <option value="any">bất kỳ</option>
          </select>
          <span>điều kiện sau:</span>
        </div>

        <div className="space-y-2">
          {rules.map((rule, index) => (
            <div key={index} className="flex flex-wrap items-center gap-2">
              <select value={rule.field} onChange={(e) => changeField(index, e.target.value as SmartField)} className={input} aria-label="Trường">
                {(Object.keys(FIELD_LABEL) as SmartField[]).map((f) => <option key={f} value={f}>{FIELD_LABEL[f]}</option>)}
              </select>
              <select value={rule.op} onChange={(e) => patch(index, { op: e.target.value as SmartOp })} className={input} aria-label="Phép so sánh">
                {FIELD_OPS[rule.field].map((op) => <option key={op} value={op}>{OP_LABEL[op]}</option>)}
              </select>
              {rule.field === 'favorite' ? (
                <select value={String(rule.value)} onChange={(e) => patch(index, { value: e.target.value === 'true' })} className={input} aria-label="Giá trị">
                  <option value="true">đã yêu thích</option>
                  <option value="false">chưa yêu thích</option>
                </select>
              ) : rule.field === 'quality' ? (
                <select value={String(rule.value)} onChange={(e) => patch(index, { value: e.target.value })} className={input} aria-label="Giá trị">
                  <option value="hires">Hi-Res</option>
                  <option value="lossless">Lossless</option>
                  <option value="lossy">Nén (lossy)</option>
                </select>
              ) : NUMERIC.includes(rule.field) ? (
                <input type="number" min={0} max={rule.field === 'rating' ? 5 : undefined} value={Number(rule.value)}
                  onChange={(e) => patch(index, { value: e.target.value === '' ? 0 : Number(e.target.value) })} className={`${input} w-20`} aria-label="Giá trị" />
              ) : (
                <input value={String(rule.value)} onChange={(e) => patch(index, { value: e.target.value })} maxLength={200}
                  className={`${input} flex-1 min-w-[8rem]`} aria-label="Giá trị" />
              )}
              <button onClick={() => setRules((list) => list.filter((_, i) => i !== index))} aria-label="Xóa điều kiện"
                className="p-1 text-zinc-500 hover:text-rose-400"><Trash2 size={14} /></button>
            </div>
          ))}
          <button onClick={() => setRules((list) => [...list, makeRule('genre')])} disabled={rules.length >= 20}
            className="flex items-center gap-1.5 text-xs text-rose-300 hover:text-rose-200 disabled:opacity-40">
            <Plus size={13} /> Thêm điều kiện
          </button>
        </div>

        <div className="flex flex-wrap items-center gap-3 text-xs text-zinc-400">
          <label className="flex items-center gap-2">Sắp xếp
            <select value={sort} onChange={(e) => setSort(e.target.value as SmartSort)} className={input}>
              {(Object.keys(SORT_LABEL) as SmartSort[]).map((s) => <option key={s} value={s}>{SORT_LABEL[s]}</option>)}
            </select>
          </label>
          <label className="flex items-center gap-2">Giới hạn
            <input type="number" min={0} max={5000} value={limit} onChange={(e) => setLimit(Math.max(0, Number(e.target.value) || 0))}
              className={`${input} w-20`} aria-label="Giới hạn số bài" />
            <span className="text-zinc-500">(0 = không giới hạn)</span>
          </label>
        </div>

        <div className="flex justify-end gap-2 pt-2">
          <button onClick={onClose} className="px-4 py-2 rounded-xl bg-white/10 hover:bg-white/15 text-white text-xs">Hủy</button>
          <button onClick={submit} className="px-4 py-2 rounded-xl bg-rose-500 hover:bg-rose-400 text-white text-xs font-semibold">Lưu</button>
        </div>
      </div>
    </div>
  );
};
