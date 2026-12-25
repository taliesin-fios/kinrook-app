/** The inline "didn't save" line under an editor's header (see useSaveAction). */
export function SaveErrorNotice({ message }: { message: string | null }) {
  if (!message) return null;
  return (
    <div
      role="alert"
      className="mx-6 mt-4 rounded-2xl px-5 py-3 text-base font-medium"
      style={{ backgroundColor: 'rgba(153,27,27,0.5)', border: '1px solid #dc2626', color: '#fca5a5' }}
    >
      ⚠️ {message} Your changes are still here.
    </div>
  );
}

/**
 * Why an editor refused to save. Goes straight under the header, outside the
 * part of the form that scrolls: Save is always on screen, so its answer has
 * to be too.
 */
export function FormErrorNotice({ message }: { message: string }) {
  if (!message) return null;
  return (
    <div
      role="alert"
      className="mx-6 mt-4 rounded-2xl px-5 py-3 text-base font-medium flex-shrink-0"
      style={{ backgroundColor: 'rgba(153,27,27,0.5)', border: '1px solid #dc2626', color: '#fca5a5' }}
    >
      {message}
    </div>
  );
}
