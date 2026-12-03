'use client';

import { useState } from 'react';
import type { ParticipantFieldConfig } from '@/types';
import { HiOutlinePlus, HiOutlinePencil, HiOutlineTrash } from 'react-icons/hi2';

interface ParticipantFieldsConfiguratorProps {
  fields: ParticipantFieldConfig[];
  onChange: (fields: ParticipantFieldConfig[]) => void;
}

const emptyDraft = { label: '', visibleOnPortal: false };

export default function ParticipantFieldsConfigurator({ fields, onChange }: ParticipantFieldsConfiguratorProps) {
  const [editing, setEditing] = useState<string | null>(null);
  const [draft, setDraft] = useState(emptyDraft);
  const [adding, setAdding] = useState(false);

  const handleAdd = () => {
    if (!draft.label.trim()) return;
    const newField: ParticipantFieldConfig = {
      key: `pf_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      label: draft.label.trim(),
      visibleOnPortal: draft.visibleOnPortal,
    };
    onChange([...fields, newField]);
    setDraft(emptyDraft);
    setAdding(false);
  };

  const handleUpdate = (key: string) => {
    if (!draft.label.trim()) return;
    onChange(fields.map((f) => (f.key === key ? { ...f, label: draft.label.trim(), visibleOnPortal: draft.visibleOnPortal } : f)));
    setEditing(null);
    setDraft(emptyDraft);
  };

  const handleRemove = (key: string) => {
    const field = fields.find((f) => f.key === key);
    if (!confirm(`Delete "${field?.label || 'this field'}"? Any values already assigned under it will no longer be shown anywhere. This cannot be undone.`)) return;
    onChange(fields.filter((f) => f.key !== key));
    if (editing === key) { setEditing(null); setDraft(emptyDraft); }
  };

  const startEdit = (field: ParticipantFieldConfig) => {
    setEditing(field.key);
    setDraft({ label: field.label, visibleOnPortal: field.visibleOnPortal });
    setAdding(false);
  };

  const draftFormJsx = (onSave: () => void, onCancel: () => void) => (
    <div className="border border-gray-200 dark:border-gray-700 rounded-lg p-3 space-y-2">
      <div className="grid grid-cols-2 gap-3">
        <div>
          <label className="label">Field Name *</label>
          <input
            type="text"
            value={draft.label}
            onChange={(e) => setDraft({ ...draft, label: e.target.value })}
            className="input"
            placeholder="e.g. Room Number, Seat Assignment, Result"
          />
        </div>
        <div className="flex items-end pb-1">
          <label className="flex items-center gap-2 cursor-pointer">
            <input
              type="checkbox"
              checked={draft.visibleOnPortal}
              onChange={(e) => setDraft({ ...draft, visibleOnPortal: e.target.checked })}
              className="rounded border-gray-300 dark:border-gray-600 text-primary-600 focus:ring-primary-500"
            />
            <span className="text-sm text-gray-700 dark:text-gray-300">Visible on Portal</span>
          </label>
        </div>
      </div>
      <p className="text-xs text-gray-500 dark:text-gray-400">
        {draft.visibleOnPortal
          ? 'Registrants will see this value on their event portal page once assigned.'
          : 'Staff-only — never shown to the registrant (e.g. a result you want to reveal later, or an internal note).'}
      </p>
      <div className="flex gap-2 pt-1">
        <button type="button" onClick={onSave} disabled={!draft.label.trim()} className="btn-primary text-sm px-3 py-1.5">Save</button>
        <button type="button" onClick={onCancel} className="btn-secondary text-sm px-3 py-1.5">Cancel</button>
      </div>
    </div>
  );

  return (
    <div className="space-y-3">
      {fields.length > 0 && (
        <div className="space-y-2">
          {fields.map((field) => (
            <div key={field.key}>
              {editing === field.key ? (
                draftFormJsx(() => handleUpdate(field.key), () => { setEditing(null); setDraft(emptyDraft); })
              ) : (
                <div className="flex items-center gap-2 p-2 border border-gray-200 dark:border-gray-700 rounded-lg">
                  <div className="flex-1 min-w-0">
                    <div className="flex items-center gap-2">
                      <p className="text-sm font-medium text-gray-900 dark:text-gray-100 truncate">{field.label}</p>
                      <span className={`text-[10px] px-1.5 py-0.5 rounded uppercase ${
                        field.visibleOnPortal
                          ? 'bg-green-100 dark:bg-green-900/30 text-green-700 dark:text-green-400'
                          : 'bg-gray-100 dark:bg-gray-700 text-gray-500 dark:text-gray-400'
                      }`}>
                        {field.visibleOnPortal ? 'Portal Visible' : 'Staff Only'}
                      </span>
                    </div>
                  </div>
                  <div className="flex items-center gap-0.5">
                    <button type="button" onClick={() => startEdit(field)} className="p-1 text-gray-400 hover:text-primary-600">
                      <HiOutlinePencil className="w-3.5 h-3.5" />
                    </button>
                    <button type="button" onClick={() => handleRemove(field.key)} className="p-1 text-gray-400 hover:text-red-600">
                      <HiOutlineTrash className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
              )}
            </div>
          ))}
        </div>
      )}

      {adding ? (
        draftFormJsx(handleAdd, () => { setAdding(false); setDraft(emptyDraft); })
      ) : (
        <button type="button" onClick={() => { setAdding(true); setEditing(null); setDraft(emptyDraft); }} className="flex items-center gap-1.5 text-sm text-primary-600 hover:text-primary-700">
          <HiOutlinePlus className="w-4 h-4" /> Add Field
        </button>
      )}
    </div>
  );
}
