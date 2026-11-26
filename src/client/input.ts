import { KEY_BACKSPACE, KEY_DELETE_WORD, KEY_SUBMIT } from '../shared/typing.ts';

/**
 * Convierte lo que se escribe en un <textarea> oculto en "teclas" para el juego.
 *
 * No usamos `keydown` para los caracteres porque con teclado español las tildes
 * son teclas muertas (´ + a = á) y en móviles todo pasa por composición (IME).
 * En vez de eso dejamos que el navegador componga el carácter final en el
 * textarea, lo leemos cuando termina la composición y lo vaciamos.
 * Devuelve una función para desconectar los eventos.
 */
export function attachTypingInput(el: HTMLTextAreaElement, onKeys: (keys: string) => void): () => void {
  let composing = false;

  const flush = () => {
    if (composing) return;
    const value = el.value;
    if (value) {
      el.value = '';
      onKeys(value);
    }
  };

  const onKeyDown = (e: KeyboardEvent) => {
    if (e.isComposing || e.keyCode === 229) return;
    if (e.key === 'Backspace') {
      e.preventDefault();
      flush();
      onKeys(e.ctrlKey || e.altKey || e.metaKey ? KEY_DELETE_WORD : KEY_BACKSPACE);
    } else if (e.key === 'Enter') {
      e.preventDefault();
      flush();
      onKeys(KEY_SUBMIT);
    } else if (e.key === 'Tab') {
      e.preventDefault();
    }
  };

  // Teclados móviles: el retroceso no siempre llega como keydown
  const onBeforeInput = (e: InputEvent) => {
    if (e.inputType === 'insertFromPaste' || e.inputType === 'insertFromDrop') {
      e.preventDefault();
      return;
    }
    if ((e.inputType === 'deleteContentBackward' || e.inputType === 'deleteWordBackward') && el.value === '' && !composing) {
      e.preventDefault();
      onKeys(e.inputType === 'deleteWordBackward' ? KEY_DELETE_WORD : KEY_BACKSPACE);
    }
  };

  const onCompositionStart = () => {
    composing = true;
  };
  const onCompositionEnd = () => {
    composing = false;
    flush();
  };
  const onInput = (e: Event) => {
    if (!(e as InputEvent).isComposing) flush();
  };
  const block = (e: Event) => e.preventDefault();

  el.addEventListener('keydown', onKeyDown);
  el.addEventListener('beforeinput', onBeforeInput);
  el.addEventListener('compositionstart', onCompositionStart);
  el.addEventListener('compositionend', onCompositionEnd);
  el.addEventListener('input', onInput);
  el.addEventListener('paste', block);
  el.addEventListener('drop', block);

  return () => {
    el.removeEventListener('keydown', onKeyDown);
    el.removeEventListener('beforeinput', onBeforeInput);
    el.removeEventListener('compositionstart', onCompositionStart);
    el.removeEventListener('compositionend', onCompositionEnd);
    el.removeEventListener('input', onInput);
    el.removeEventListener('paste', block);
    el.removeEventListener('drop', block);
  };
}
