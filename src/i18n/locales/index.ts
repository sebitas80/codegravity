import type { Language } from '@/types'
import type { Locale } from '../types'
import en from './en'
import es from './es'
import fr from './fr'
import de from './de'
import pt from './pt'
import zh from './zh'
import hi from './hi'
import ar from './ar'
import ru from './ru'
import ja from './ja'
import ko from './ko'
import it from './it'
import tr from './tr'
import id from './id'

/** Order here is the order of the Settings language picker. */
export const LOCALES: Record<Language, Locale> = { en, es, fr, de, pt, zh, hi, ar, ru, ja, ko, it, tr, id }
