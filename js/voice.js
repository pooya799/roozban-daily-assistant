/* =========================================================
   روزبان — Web Speech API Voice Input & Spoken Reminders (TTS)
   ========================================================= */

export function isVoiceSupported() {
  return Boolean(window.SpeechRecognition || window.webkitSpeechRecognition);
}

export class VoiceController {
  constructor({ lang = 'fa-IR', onStart, onResult, onError, onEnd }) {
    this.lang = lang;
    this.onStart = onStart;
    this.onResult = onResult;
    this.onError = onError;
    this.onEnd = onEnd;
    this.recognition = null;
    this.listening = false;
    this.finalTranscript = '';
  }

  setLang(lang) {
    this.lang = lang || 'fa-IR';
    if (this.recognition) this.recognition.lang = this.lang;
  }

  toggle() {
    if (this.listening) {
      this.stop();
    } else {
      this.start();
    }
  }

  start() {
    const SpeechRec = window.SpeechRecognition || window.webkitSpeechRecognition;
    if (!SpeechRec) {
      this.onError?.('مرورگر فعلی از تشخیص گفتار صوتی پشتیبانی نمی‌کنه؛ لطفاً متن رو تایپ کن یا در کروم اندروید بازش کن.');
      return;
    }

    try {
      this.finalTranscript = '';
      this.recognition = new SpeechRec();
      this.recognition.lang = this.lang;
      this.recognition.continuous = false;
      this.recognition.interimResults = true;
      this.recognition.maxAlternatives = 1;

      this.recognition.onstart = () => {
        this.listening = true;
        this.onStart?.();
      };

      this.recognition.onresult = (event) => {
        let interim = '';
        for (let i = event.resultIndex; i < event.results.length; i++) {
          const text = event.results[i][0].transcript;
          if (event.results[i].isFinal) {
            this.finalTranscript += `${text} `;
          } else {
            interim += text;
          }
        }
        this.onResult?.({
          finalText: this.finalTranscript.trim(),
          interimText: interim.trim(),
          combined: `${this.finalTranscript} ${interim}`.trim()
        });
      };

      this.recognition.onerror = (event) => {
        let msg = 'دریافت صدا ناموفق بود. دوباره امتحان کن.';
        if (event.error === 'not-allowed' || event.error === 'service-not-allowed') {
          msg = 'دسترسی میکروفون داده نشده؛ از تنظیمات مرورگر اجازه میکروفون رو فعال کن.';
        } else if (event.error === 'no-speech') {
          msg = 'صدایی شنیده نشد. نزدیک‌تر صحبت کن و دوباره بزن.';
        } else if (event.error === 'network') {
          msg = 'برای تشخیص گفتار نیاز به اینترنت هست.';
        }
        this.listening = false;
        this.onError?.(msg);
      };

      this.recognition.onend = () => {
        this.listening = false;
        this.onEnd?.(this.finalTranscript.trim());
      };

      this.recognition.start();
    } catch {
      this.listening = false;
      this.onError?.('راه‌اندازی میکروفون ممکن نشد. مطمئن شو صفحه روی HTTPS باز شده.');
    }
  }

  stop() {
    try {
      this.recognition?.stop();
    } catch {
      // ignore
    }
    this.listening = false;
  }
}

export function speakPersian(text, lang = 'fa-IR') {
  if (!('speechSynthesis' in window) || !text) return;
  try {
    window.speechSynthesis.cancel();
    const utter = new SpeechSynthesisUtterance(text);
    utter.lang = lang;
    utter.rate = 0.96;
    utter.pitch = 1.0;

    const voices = window.speechSynthesis.getVoices();
    const faVoice = voices.find((v) => v.lang && v.lang.toLowerCase().startsWith('fa'));
    if (faVoice) utter.voice = faVoice;

    window.speechSynthesis.speak(utter);
  } catch {
    // ignore speech synthesis errors silently
  }
}
