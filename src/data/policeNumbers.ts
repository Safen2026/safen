export interface PoliceProContact {
  state: string;
  stateCode: string;
  phone: string;
  aliases?: readonly string[];
}

export interface NationalHelpline {
  id: string;
  title: string;
  subtitle: string;
  phone: string;
}

export const NATIONAL_HELPLINES: readonly NationalHelpline[] = [
  {
    id: 'ng-112',
    title: 'National Emergency Number',
    subtitle: 'Toll-Free Dispatch (Police, Fire & Medical)',
    phone: '112',
  },
] as const;

/**
 * Official Telephone Numbers of Police Public Relations Officers (PPRO)
 * by State Command (Nigeria Police Force Public Relations Department).
 * Sorted alphabetically by state name for fast scanning.
 */
export const POLICE_PRO_NUMBERS: readonly PoliceProContact[] = [
  { state: 'Abia', stateCode: 'AB', phone: '07059951536' },
  { state: 'Adamawa', stateCode: 'AD', phone: '08065604764' },
  { state: 'Akwa Ibom', stateCode: 'AK', phone: '09132581335', aliases: ['akwa-ibom'] },
  { state: 'Anambra', stateCode: 'AN', phone: '08039334002' },
  { state: 'Bauchi', stateCode: 'BA', phone: '08050404039' },
  { state: 'Bayelsa', stateCode: 'BY', phone: '07032702984' },
  { state: 'Benue', stateCode: 'BE', phone: '07013495466' },
  { state: 'Borno', stateCode: 'BO', phone: '09025437854' },
  { state: 'Cross River', stateCode: 'CR', phone: '07067977330' },
  { state: 'Delta', stateCode: 'DE', phone: '08131070122' },
  { state: 'Ebonyi', stateCode: 'EB', phone: '08032716251' },
  { state: 'Edo', stateCode: 'ED', phone: '08169099849' },
  { state: 'Ekiti', stateCode: 'EK', phone: '09064050086' },
  { state: 'Enugu', stateCode: 'EN', phone: '08021709005' },
  { state: 'FCT Abuja', stateCode: 'FC', phone: '07038979348', aliases: ['abuja', 'fct', 'federal capital territory'] },
  { state: 'Gombe', stateCode: 'GO', phone: '07038793973' },
  { state: 'Imo', stateCode: 'IM', phone: '08148024755' },
  { state: 'Jigawa', stateCode: 'JI', phone: '08131992027' },
  { state: 'Kaduna', stateCode: 'KD', phone: '08166405566' },
  { state: 'Kano', stateCode: 'KN', phone: '08037742748' },
  { state: 'Katsina', stateCode: 'KT', phone: '08133233534' },
  { state: 'Kebbi', stateCode: 'KE', phone: '07031635546' },
  { state: 'Kogi', stateCode: 'KO', phone: '08107899269' },
  { state: 'Kwara', stateCode: 'KW', phone: '07032108353' },
  { state: 'Lagos', stateCode: 'LA', phone: '09055390070' },
  { state: 'Nasarawa', stateCode: 'NA', phone: '08037461715', aliases: ['nassarawa'] },
  { state: 'Niger', stateCode: 'NI', phone: '08032233454' },
  { state: 'Ogun', stateCode: 'OG', phone: '08162382281' },
  { state: 'Ondo', stateCode: 'ON', phone: '08130014657' },
  { state: 'Osun', stateCode: 'OS', phone: '09060052947' },
  { state: 'Oyo', stateCode: 'OY', phone: '08132188976' },
  { state: 'Plateau', stateCode: 'PL', phone: '08060545670' },
  { state: 'Rivers', stateCode: 'RI', phone: '08036219523' },
  { state: 'Sokoto', stateCode: 'SO', phone: '08032861946' },
  { state: 'Taraba', stateCode: 'TA', phone: '08141731702' },
  { state: 'Yobe', stateCode: 'YO', phone: '08136394230' },
  { state: 'Zamfara', stateCode: 'ZA', phone: '08034805544' },
] as const;
