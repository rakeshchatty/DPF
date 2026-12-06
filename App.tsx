import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  SafeAreaView, ScrollView, View, Text, TextInput, Pressable, StyleSheet, Image, Keyboard, StatusBar as RNStatusBar,
  Alert, ActivityIndicator, KeyboardAvoidingView, Platform, AppState, AppStateStatus, Linking, Modal,
} from 'react-native';
import { StatusBar } from 'expo-status-bar';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { createClient, Session } from '@supabase/supabase-js';
import * as FileSystem from 'expo-file-system/legacy';
import * as Sharing from 'expo-sharing';
import * as ImagePicker from 'expo-image-picker';
import * as ImageManipulator from 'expo-image-manipulator';

const supabaseUrl = process.env.EXPO_PUBLIC_SUPABASE_URL ?? '';
const supabasePublishableKey = process.env.EXPO_PUBLIC_SUPABASE_ANON_KEY ?? '';
const supabase = supabaseUrl && supabasePublishableKey ? createClient(supabaseUrl, supabasePublishableKey, {
  auth: { storage: AsyncStorage, autoRefreshToken: true, persistSession: true, detectSessionInUrl: false },
}) : null;

type Profile = { full_name: string; role: 'owner' | 'technician'; is_active?: boolean };
type ManagedUser = { id: string; full_name: string; email: string; role: 'owner' | 'technician'; is_active: boolean; created_at?: string };
type InspectionRow = {
  id: string; status: string; created_at: string; service_cost: number | null; actual_service_amount?: number | null; payment_received?: boolean | null; payment_received_amount?: number | null; completed_at?: string | null;
  customers: { full_name: string; phone: string } | null;
  vehicles: { registration_number: string; make: string | null; model: string | null } | null;
};
type FieldProps = { label: string; value: string; onChangeText: (value: string) => void; placeholder?: string; keyboardType?: 'default' | 'phone-pad' | 'email-address' | 'numeric'; multiline?: boolean; secureTextEntry?: boolean; autoCapitalize?: 'none' | 'sentences' | 'words' | 'characters' };
function Field({ label, value, onChangeText, placeholder, keyboardType = 'default', multiline = false, secureTextEntry = false, autoCapitalize = 'sentences' }: FieldProps) {
  return <View style={styles.field}><Text style={styles.label}>{label}</Text><TextInput value={value} onChangeText={onChangeText} placeholder={placeholder || label} keyboardType={keyboardType} multiline={multiline} secureTextEntry={secureTextEntry} autoCapitalize={autoCapitalize} autoCorrect={false} style={[styles.input, multiline && styles.multiline]} placeholderTextColor="#8793A3" /></View>;
}
function Header() { return <View style={styles.header}><Image source={require('./assets/dpf-pro-clean-logo.png')} style={styles.headerLogo} resizeMode="contain" accessibilityLabel="DPF Pro Clean Services" /><View style={styles.headerBrandCopy}><Text style={styles.brand}>DPF CARE</Text><Text style={styles.tagline}>Inspection & service management</Text></View></View>; }
function money(value: number | null) { return value == null ? 'Not quoted' : `₹${Number(value).toLocaleString('en-IN')}`; }

// Decode a base64 string into binary bytes without relying on browser-only APIs
// such as atob or Node's Buffer (neither is guaranteed in React Native).
function base64ToUint8Array(base64: string): Uint8Array {
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
  const clean = base64.replace(/[^A-Za-z0-9+/=]/g, '');
  const outputLength = Math.floor(clean.length * 3 / 4) - (clean.endsWith('==') ? 2 : clean.endsWith('=') ? 1 : 0);
  const bytes = new Uint8Array(Math.max(0, outputLength));
  let outputIndex = 0;
  for (let i = 0; i < clean.length; i += 4) {
    const a = alphabet.indexOf(clean[i] || 'A');
    const b = alphabet.indexOf(clean[i + 1] || 'A');
    const c = clean[i + 2] === '=' || clean[i + 2] === undefined ? 0 : alphabet.indexOf(clean[i + 2]);
    const d = clean[i + 3] === '=' || clean[i + 3] === undefined ? 0 : alphabet.indexOf(clean[i + 3]);
    const chunk = (a << 18) | (b << 12) | (c << 6) | d;
    if (outputIndex < bytes.length) bytes[outputIndex++] = (chunk >> 16) & 0xff;
    if (outputIndex < bytes.length) bytes[outputIndex++] = (chunk >> 8) & 0xff;
    if (outputIndex < bytes.length) bytes[outputIndex++] = chunk & 0xff;
  }
  return bytes;
}

const PREDEFINED_FINDINGS = [
  'Burnt marks on the honeycomb structure',
  'Black exhaust gas leakage at the DPF outlet',
  'White patches and/or cracks on the substrate',
  'Mesh / Matt damage',
  'DTC P200300 with physical damage',
  'Honeycomb partially melted / deformed',
];

export default function App() {
  const [session, setSession] = useState<Session | null>(null);
  const [profile, setProfile] = useState<Profile | null>(null);
  const [booting, setBooting] = useState(true);
  const [profileLoading, setProfileLoading] = useState(false);
  const [profileError, setProfileError] = useState('');
  const [loginEmail, setLoginEmail] = useState(''); const [loginPassword, setLoginPassword] = useState(''); const [loginLoading, setLoginLoading] = useState(false);
  const [screen, setScreen] = useState<'dashboard' | 'new' | 'history' | 'details' | 'users'>('dashboard');
  const [managedUsers, setManagedUsers] = useState<ManagedUser[]>([]);
  const [usersLoading, setUsersLoading] = useState(false);
  const [userSaving, setUserSaving] = useState(false);
  const [newUserName, setNewUserName] = useState('');
  const [newUserEmail, setNewUserEmail] = useState('');
  const [newUserRole, setNewUserRole] = useState<'owner' | 'technician'>('technician');
  const [newUserPassword, setNewUserPassword] = useState('');
  const [editingUserId, setEditingUserId] = useState<string | null>(null);
  const [expandedDashboardStatus, setExpandedDashboardStatus] = useState<string | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [inspectionDetail, setInspectionDetail] = useState<any>(null);
  const [approvalDetail, setApprovalDetail] = useState<any>(null);
  const [signatureUrl, setSignatureUrl] = useState<string | null>(null);
  const [inspectionPhotos, setInspectionPhotos] = useState<any[]>([]);
  const [photoCategory, setPhotoCategory] = useState<'before' | 'after'>('before');
  const [photoUploading, setPhotoUploading] = useState(false);
  const [photoViewerUrl, setPhotoViewerUrl] = useState<string | null>(null);
  const [newInspectionPhotos, setNewInspectionPhotos] = useState<Array<{ id: string; uri: string; fileName?: string }>>([]);
  const [newPhotoPicking, setNewPhotoPicking] = useState(false);
  const [statusUpdating, setStatusUpdating] = useState(false);
  const [completeJobModalVisible, setCompleteJobModalVisible] = useState(false);
  const [completionAmount, setCompletionAmount] = useState(''); const [paymentAmount, setPaymentAmount] = useState(''); const [paymentModalVisible, setPaymentModalVisible] = useState(false); const paymentScrollRef = useRef<ScrollView | null>(null);
  const [completionPaymentReceived, setCompletionPaymentReceived] = useState(false);
  const [cleaningStartedByName, setCleaningStartedByName] = useState<string | null>(null);
  const [completedByName, setCompletedByName] = useState<string | null>(null);
  const [editingInspectionId, setEditingInspectionId] = useState<string | null>(null);
  const [rows, setRows] = useState<InspectionRow[]>([]); const [listLoading, setListLoading] = useState(false);
  const [inspectionSearch, setInspectionSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState('all');
  const [paymentFilter, setPaymentFilter] = useState<'all' | 'pending' | 'received'>('all');
  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');
  const [quotePeriod, setQuotePeriod] = useState<'today' | 'week' | 'month' | 'lastMonth' | 'year'>('month');
  const [customerName, setCustomerName] = useState(''); const [phone, setPhone] = useState(''); const [email, setEmail] = useState('');
  const [selectedCustomerId, setSelectedCustomerId] = useState<string | null>(null); const [customerLookupLoading, setCustomerLookupLoading] = useState(false); const [customerLookupMessage, setCustomerLookupMessage] = useState('');
  const [registration, setRegistration] = useState(''); const [make, setMake] = useState(''); const [model, setModel] = useState(''); const [year, setYear] = useState(''); const [vin, setVin] = useState(''); const [mileage, setMileage] = useState('');
  const [selectedVehicleId, setSelectedVehicleId] = useState<string | null>(null); const [vehicleLookupLoading, setVehicleLookupLoading] = useState(false); const [vehicleLookupMessage, setVehicleLookupMessage] = useState('');
  const [vehicleAssociationCustomerName, setVehicleAssociationCustomerName] = useState('');
  const [needsVehicleAssociation, setNeedsVehicleAssociation] = useState(false);
  const [associationSaving, setAssociationSaving] = useState(false);
  const [approvalSendingId, setApprovalSendingId] = useState<string | null>(null);
  const [documentOpeningId, setDocumentOpeningId] = useState<string | null>(null);
  const [pressure, setPressure] = useState(''); const [soot, setSoot] = useState(''); const [ash, setAsh] = useState(''); const [faultCodes, setFaultCodes] = useState(''); const [selectedFindings, setSelectedFindings] = useState<string[]>([]); const [otherFinding, setOtherFinding] = useState(''); const [recommendation, setRecommendation] = useState('DPF cleaning recommended'); const [serviceCost, setServiceCost] = useState(''); const [saving, setSaving] = useState(false);
  const configError = useMemo(() => !supabaseUrl ? 'EXPO_PUBLIC_SUPABASE_URL is missing from .env.' : !supabasePublishableKey ? 'EXPO_PUBLIC_SUPABASE_ANON_KEY is missing from .env.' : '', []);

  useEffect(() => {
    if (!supabase) { setBooting(false); return; }
    let mounted = true;
    supabase.auth.getSession().then(({ data, error }) => { if (!mounted) return; if (error) console.warn(error.message); setSession(data.session); setBooting(false); });
    const { data: listener } = supabase.auth.onAuthStateChange((_event, newSession) => setSession(newSession));
    const sub = AppState.addEventListener('change', (state: AppStateStatus) => state === 'active' ? supabase.auth.startAutoRefresh() : supabase.auth.stopAutoRefresh());
    supabase.auth.startAutoRefresh();
    return () => { mounted = false; listener.subscription.unsubscribe(); sub.remove(); supabase.auth.stopAutoRefresh(); };
  }, []);

  useEffect(() => {
    if (!supabase) return;
    const handleAuthLink = async (url: string | null) => {
      if (!url) return;
      const fragment = url.includes('#') ? url.split('#').pop() || '' : url.split('?').pop() || '';
      const params: Record<string, string> = {};
      fragment.split('&').forEach(part => {
        const [key, ...rest] = part.split('=');
        if (key) params[decodeURIComponent(key)] = decodeURIComponent(rest.join('=').replace(/\+/g, ' '));
      });
      if (params.access_token && params.refresh_token) {
        const { error } = await supabase.auth.setSession({ access_token: params.access_token, refresh_token: params.refresh_token });
        if (error) Alert.alert('Invitation link error', error.message);
      }
    };
    Linking.getInitialURL().then(handleAuthLink).catch(error => console.warn('Could not read invitation link:', error));
    const subscription = Linking.addEventListener('url', event => { handleAuthLink(event.url); });
    return () => subscription.remove();
  }, []);

  useEffect(() => {
    let active = true;
    async function loadProfile() {
      if (!supabase || !session?.user) { setProfile(null); setProfileError(''); return; }
      setProfileLoading(true); setProfileError('');
      const { data, error } = await supabase.from('profiles').select('full_name, role, is_active').eq('id', session.user.id).single();
      if (!active) return;
      if (error) { setProfile(null); setProfileError(error.code === 'PGRST116' ? 'Your login exists, but your profile is missing in public.profiles.' : error.message); }
      else if (data.is_active === false) { setProfile(null); setProfileError('Your account has been deactivated. Please contact an owner.'); await supabase.auth.signOut(); }
      else setProfile(data as Profile);
      setProfileLoading(false);
    }
    loadProfile(); return () => { active = false; };
  }, [session?.user?.id]);

  async function loadInspections() {
    if (!supabase || !session?.user) return;
    setListLoading(true);
    const { data, error } = await supabase.from('inspections').select('id,status,created_at,completed_at,service_cost,actual_service_amount,payment_received,payment_received_amount,customers(full_name,phone),vehicles(registration_number,make,model)').order('created_at', { ascending: false }).limit(1000);
    if (error) Alert.alert('Could not load inspections', error.message);
    else setRows((data || []) as unknown as InspectionRow[]);
    setListLoading(false);
  }
  useEffect(() => { if (session?.user && profile) loadInspections(); }, [session?.user?.id, profile?.role]);

  async function signIn() {
    if (!supabase) {
      Alert.alert('Configuration missing', configError);
      return;
    }

    if (!loginEmail.trim() || !loginPassword) {
      Alert.alert('Missing details', 'Enter your email and password.');
      return;
    }

    setLoginLoading(true);
    try {
      const { error } = await supabase.auth.signInWithPassword({
        email: loginEmail.trim().toLowerCase(),
        password: loginPassword,
      });

      if (error) {
        Alert.alert('Sign-in failed', error.message);
      }
    } catch (error) {
      Alert.alert(
        'Sign-in failed',
        error instanceof Error ? error.message : 'Unexpected error.',
      );
    } finally {
      setLoginLoading(false);
    }
  }

  async function signOut() { if (!supabase) return; const { error } = await supabase.auth.signOut(); if (error) Alert.alert('Sign-out failed', error.message); setProfile(null); }

  async function callUserManagement(body: Record<string, unknown>) {
    if (!supabase) throw new Error('Supabase is not configured.');
    const { data, error } = await supabase.functions.invoke('manage-users', { body });
    if (error) throw new Error(error.message || 'User management request failed.');
    if (data?.error) throw new Error(data.error);
    return data;
  }

  async function loadManagedUsers() {
    if (!supabase || profile?.role !== 'owner') return;
    setUsersLoading(true);
    try {
      const data = await callUserManagement({ action: 'list' });
      setManagedUsers((data.users || []) as ManagedUser[]);
    } catch (error) {
      Alert.alert('Could not load users', error instanceof Error ? error.message : 'Unexpected error.');
    } finally { setUsersLoading(false); }
  }

  function resetUserForm() {
    setEditingUserId(null); setNewUserName(''); setNewUserEmail(''); setNewUserPassword(''); setNewUserRole('technician');
  }

  function beginEditManagedUser(user: ManagedUser) {
    setEditingUserId(user.id); setNewUserName(user.full_name || ''); setNewUserEmail(user.email || ''); setNewUserPassword(''); setNewUserRole(user.role);
  }

  async function saveManagedUser() {
    if (!newUserName.trim() || !newUserEmail.trim()) return Alert.alert('Missing details', 'Enter the full name and login email.');
    if (!/^\S+@\S+\.\S+$/.test(newUserEmail.trim())) return Alert.alert('Invalid login email', 'Enter a valid email address.');
    if (!editingUserId && newUserPassword.length < 8) return Alert.alert('Password required', 'Set a temporary password with at least 8 characters.');
    if (newUserPassword && newUserPassword.length < 8) return Alert.alert('Password too short', 'Use at least 8 characters.');
    setUserSaving(true);
    try {
      if (editingUserId) {
        await callUserManagement({ action: 'update', user_id: editingUserId, full_name: newUserName.trim(), email: newUserEmail.trim().toLowerCase(), role: newUserRole, ...(newUserPassword ? { password: newUserPassword } : {}) });
        Alert.alert('User updated', 'User details and access have been updated.');
      } else {
        await callUserManagement({ action: 'create', full_name: newUserName.trim(), email: newUserEmail.trim().toLowerCase(), password: newUserPassword, role: newUserRole });
        Alert.alert('User created', 'The account is ready. Share the login email and temporary password securely with the user.');
      }
      resetUserForm(); await loadManagedUsers();
    } catch (error) { Alert.alert(editingUserId ? 'Could not update user' : 'Could not create user', error instanceof Error ? error.message : 'Unexpected error.'); }
    finally { setUserSaving(false); }
  }

  async function changeManagedUserStatus(user: ManagedUser) {
    const nextActive = !user.is_active;
    Alert.alert(nextActive ? 'Activate account?' : 'Deactivate account?', `${nextActive ? 'Restore' : 'Disable'} access for ${user.full_name}? Their inspection history will be preserved.`, [
      { text: 'Cancel', style: 'cancel' },
      { text: nextActive ? 'Activate' : 'Deactivate', style: nextActive ? 'default' : 'destructive', onPress: async () => {
        try { await callUserManagement({ action: 'set_status', user_id: user.id, is_active: nextActive }); await loadManagedUsers(); }
        catch (error) { Alert.alert('Could not update account', error instanceof Error ? error.message : 'Unexpected error.'); }
      } },
    ]);
  }

  function normalizePhone(value: string) { return value.replace(/[\s()-]/g, ''); }
  function normalizeRegistration(value: string) { return value.replace(/\s+/g, '').toUpperCase(); }

  async function lookupCustomer() {
    if (!supabase) return;
    const normalizedPhone = normalizePhone(phone);
    if (!normalizedPhone) return Alert.alert('Mobile number required', 'Enter a mobile number before searching.');
    setCustomerLookupLoading(true); setCustomerLookupMessage(''); setSelectedCustomerId(null);
    const { data, error } = await supabase.from('customers').select('id,full_name,phone,email').eq('phone', normalizedPhone).maybeSingle();
    setCustomerLookupLoading(false);
    if (error) return Alert.alert('Customer search failed', error.message);
    if (data) {
      setSelectedCustomerId(data.id); setCustomerName(data.full_name); setPhone(data.phone); setEmail(data.email || '');
      setCustomerLookupMessage('Existing customer found. This customer will be reused.');
    } else {
      setCustomerLookupMessage('No customer found. A new customer will be created when you save.');
    }
  }

  async function lookupVehicle() {
    if (!supabase) return;
    const normalizedRegistration = normalizeRegistration(registration);
    if (!normalizedRegistration) return Alert.alert('Registration required', 'Enter a vehicle registration number before searching.');
    if (!phone.trim() || !customerName.trim()) {
      return Alert.alert('Customer details required', 'Enter the customer name and mobile number before searching for a vehicle.');
    }

    setVehicleLookupLoading(true);
    setVehicleLookupMessage('');
    setSelectedVehicleId(null);
    setVehicleAssociationCustomerName('');
    setNeedsVehicleAssociation(false);

    try {
      // If this is a new customer, create the customer record now so the
      // vehicle history can be associated with a real customer ID.
      let targetCustomerId = selectedCustomerId;
      if (!targetCustomerId) {
        const normalizedPhone = normalizePhone(phone);
        const { data: existingCustomer, error: customerSearchError } = await supabase
          .from('customers')
          .select('id,full_name,phone,email')
          .eq('phone', normalizedPhone)
          .maybeSingle();
        if (customerSearchError) throw customerSearchError;

        if (existingCustomer) {
          targetCustomerId = existingCustomer.id;
          setSelectedCustomerId(existingCustomer.id);
          setCustomerName(existingCustomer.full_name);
          setPhone(existingCustomer.phone);
          setEmail(existingCustomer.email || '');
        } else {
          const { data: createdCustomer, error: customerCreateError } = await supabase
            .from('customers')
            .insert({
              full_name: customerName.trim(),
              phone: normalizedPhone,
              email: email.trim() || null,
              created_by: session?.user.id,
            })
            .select('id')
            .single();
          if (customerCreateError) throw customerCreateError;
          targetCustomerId = createdCustomer.id;
          setSelectedCustomerId(createdCustomer.id);
          setCustomerLookupMessage('New customer created and ready to use.');
        }
      }

      const { data: vehicle, error: vehicleError } = await supabase
        .from('vehicles')
        .select('id,customer_id,registration_number,make,model,manufacturing_year,vin,odometer_km')
        .ilike('registration_number', normalizedRegistration)
        .maybeSingle();

      if (vehicleError) throw vehicleError;

      if (!vehicle) {
        setVehicleLookupMessage('No vehicle found. A new vehicle will be created when you save.');
        return;
      }

      // The history table is authoritative. vehicles.customer_id is retained only
      // as a legacy field and is not changed when a vehicle changes customers.
      const { data: association, error: associationError } = await supabase
        .from('vehicle_customer_history')
        .select('customer_id, customers(full_name)')
        .eq('vehicle_id', vehicle.id)
        .is('valid_to', null)
        .maybeSingle();

      if (associationError) throw associationError;

      let currentCustomerId: string | null = association?.customer_id ?? null;
      let currentCustomerName = '';
      if (association) {
        const associatedCustomer = association.customers as unknown as { full_name: string } | null;
        currentCustomerName = associatedCustomer?.full_name ?? 'Existing customer';
      } else if (vehicle.customer_id) {
        // Fallback for any legacy vehicle not yet represented in history.
        const { data: legacyCustomer, error: legacyError } = await supabase
          .from('customers')
          .select('id,full_name')
          .eq('id', vehicle.customer_id)
          .maybeSingle();
        if (legacyError) throw legacyError;
        currentCustomerId = legacyCustomer?.id ?? null;
        currentCustomerName = legacyCustomer?.full_name ?? 'Existing customer';
      }

      setSelectedVehicleId(vehicle.id);
      setRegistration(vehicle.registration_number);
      setMake(vehicle.make || '');
      setModel(vehicle.model || '');
      setYear(vehicle.manufacturing_year ? String(vehicle.manufacturing_year) : '');
      setVin(vehicle.vin || '');
      setMileage(vehicle.odometer_km != null ? String(vehicle.odometer_km) : '');
      setVehicleAssociationCustomerName(currentCustomerName);

      if (currentCustomerId && currentCustomerId !== targetCustomerId) {
        setNeedsVehicleAssociation(true);
        setVehicleLookupMessage(`Existing vehicle found. Its current customer association is ${currentCustomerName}. You can associate it with ${customerName.trim()} for this new service record.`);
      } else {
        setNeedsVehicleAssociation(false);
        setVehicleLookupMessage('Existing vehicle found and already associated with this customer. It will be reused.');
      }
    } catch (error) {
      Alert.alert('Vehicle search failed', error instanceof Error ? error.message : 'Unexpected error.');
    } finally {
      setVehicleLookupLoading(false);
    }
  }

  async function associateVehicleWithSelectedCustomer() {
    if (!supabase || !session?.user || !selectedVehicleId || !selectedCustomerId) {
      return Alert.alert('Missing details', 'Search for a customer and an existing vehicle first.');
    }
    setAssociationSaving(true);
    try {
      const { error } = await supabase.rpc('reassign_vehicle_customer', {
        p_vehicle_id: selectedVehicleId,
        p_new_customer_id: selectedCustomerId,
        p_relationship_type: 'customer_association',
      });
      if (error) throw error;

      setNeedsVehicleAssociation(false);
      setVehicleAssociationCustomerName(customerName.trim());
      setVehicleLookupMessage(`Vehicle is now associated with ${customerName.trim()}. Previous customer history has been preserved.`);
      Alert.alert('Vehicle association updated', 'The previous association was retained in vehicle history.');
    } catch (error) {
      Alert.alert('Could not update vehicle association', error instanceof Error ? error.message : 'Unexpected error.');
    } finally {
      setAssociationSaving(false);
    }
  }

  async function sendApprovalLinkForInspection(inspectionId: string, customerFullName: string, customerPhone: string) {
    if (!supabase || !session?.user) throw new Error('Please sign in again before sending approval.');
    if (!customerPhone?.trim()) throw new Error('Customer phone number is missing. Add a phone number before sending approval.');
    const { data, error } = await supabase.functions.invoke('issue-approval-link', {
      body: { inspection_id: inspectionId },
    });
    if (error) throw error;
    if (!data?.approval_url) throw new Error('The approval link was not returned.');
    let phoneNumber = customerPhone.replace(/\D/g, '');
    if (phoneNumber.length === 10) phoneNumber = `91${phoneNumber}`;
    if (phoneNumber.length < 10) throw new Error('The customer phone number is not valid for WhatsApp.');
    const message = `Hello ${customerFullName || 'Customer'},\n\nPlease review your DPF inspection and customer consent form, including the inspection photos, using this secure link:\n${data.approval_url}\n\nThis link expires at ${new Date(data.expires_at).toLocaleString('en-IN')}.`;
    await Linking.openURL(`https://wa.me/${phoneNumber}?text=${encodeURIComponent(message)}`);
  }

  async function sendApprovalLink(row: InspectionRow) {
    if (!supabase || !session?.user) return Alert.alert('Sign in required', 'Please sign in again.');
    if (!row.customers?.phone) return Alert.alert('Customer phone missing', 'Add a customer phone number before sending an approval link.');
    setApprovalSendingId(row.id);
    try {
      await sendApprovalLinkForInspection(row.id, row.customers.full_name || 'Customer', row.customers.phone);
      await loadInspections();
    } catch (error) {
      Alert.alert('Could not create approval link', error instanceof Error ? error.message : 'Unexpected error.');
    } finally {
      setApprovalSendingId(null);
    }
  }


  async function openInspectionDetails(row: InspectionRow) {
    if (!supabase) return;
    setDetailLoading(true);
    setInspectionDetail(null); setApprovalDetail(null); setSignatureUrl(null);
    setCleaningStartedByName(null); setCompletedByName(null);
    setScreen('details');
    try {
      const { data, error } = await supabase.from('inspections')
        .select('id,status,created_at,service_cost,currency_code,differential_pressure,soot_reading,ash_reading,fault_codes,findings,recommendation,cleaning_started_at,cleaning_started_by,completed_at,completed_by,actual_service_amount,payment_received,payment_received_amount,payment_received_at,payment_received_by,customers(full_name,phone,email),vehicles(registration_number,make,model,manufacturing_year,vin,odometer_km)')
        .eq('id', row.id).single();
      if (error) throw error;
      setInspectionDetail(data);
      if (data.cleaning_started_by) {
        const { data: starter } = await supabase.from('profiles').select('full_name').eq('id', data.cleaning_started_by).maybeSingle();
        setCleaningStartedByName(starter?.full_name || 'Staff member');
      }
      if (data.completed_by) {
        const { data: finisher } = await supabase.from('profiles').select('full_name').eq('id', data.completed_by).maybeSingle();
        setCompletedByName(finisher?.full_name || 'Staff member');
      }
      const { data: approval, error: approvalError } = await supabase.from('approvals')
        .select('status,customer_name_confirmed,accepted_at,accepted_terms_snapshot,signature_storage_path')
        .eq('inspection_id', row.id).order('created_at', { ascending: false }).limit(1).maybeSingle();
      if (approvalError) throw approvalError;
      setApprovalDetail(approval);
      const { data: photoRows, error: photosError } = await supabase
        .from('inspection_photos')
        .select('id,inspection_id,storage_path,photo_type,created_at')
        .eq('inspection_id', row.id)
        .order('created_at', { ascending: false });
      if (photosError) throw photosError;
      const photosWithUrls = await Promise.all((photoRows || []).map(async (photo: any) => {
        const { data: signedPhoto, error: photoUrlError } = await supabase.storage
          .from('inspection-files').createSignedUrl(photo.storage_path, 60 * 60);
        if (photoUrlError) throw photoUrlError;
        return { ...photo, signedUrl: signedPhoto?.signedUrl || null };
      }));
      setInspectionPhotos(photosWithUrls);
      if (approval?.signature_storage_path) {
        const { data: signed, error: signedError } = await supabase.storage.from('inspection-files')
          .createSignedUrl(approval.signature_storage_path, 60 * 60);
        if (signedError) throw signedError;
        setSignatureUrl(signed?.signedUrl || null);
      }
    } catch (error) {
      Alert.alert('Could not load inspection details', error instanceof Error ? error.message : 'Unexpected error.');
      setScreen('history');
    } finally { setDetailLoading(false); }
  }


  async function changeJobStatus(nextStatus: 'cleaning_in_progress' | 'completed') {
    if (!supabase || !session?.user || !inspectionDetail?.id) return;
    if (!profile || !['owner', 'technician'].includes(profile.role)) {
      Alert.alert('Permission denied', 'Only an owner or technician can update job status.');
      return;
    }
    const expectedStatus = nextStatus === 'cleaning_in_progress' ? 'approved' : 'cleaning_in_progress';
    if (inspectionDetail.status !== expectedStatus) {
      Alert.alert('Status changed', 'Refresh the inspection and try again.');
      return;
    }
    if (nextStatus === 'completed') {
      setCompletionAmount(String(inspectionDetail?.service_cost ?? inspectionDetail?.actual_service_amount ?? ''));
      setCompletionPaymentReceived(false);
      setCompleteJobModalVisible(true);
      return;
    }
    Alert.alert('Start cleaning', 'Start cleaning for this approved job?', [
      { text: 'Cancel', style: 'cancel' },
      { text: 'Start cleaning', onPress: async () => {
        setStatusUpdating(true);
        try {
          const now = new Date().toISOString();
          const { data, error } = await supabase.from('inspections').update({
            status: nextStatus, cleaning_started_at: now, cleaning_started_by: session.user.id,
          }).eq('id', inspectionDetail.id).eq('status', expectedStatus)
            .select('id,status,cleaning_started_at,cleaning_started_by').maybeSingle();
          if (error) throw error;
          if (!data) throw new Error('The job status was changed elsewhere. Refresh and try again.');
          setInspectionDetail((current: any) => ({ ...current, ...data }));
          setCleaningStartedByName(profile.full_name || 'Current staff member');
          await loadInspections();
          Alert.alert('Job updated', 'Cleaning is now in progress.');
        } catch (error) {
          Alert.alert('Could not update job', error instanceof Error ? error.message : 'Unexpected error.');
        } finally { setStatusUpdating(false); }
      } },
    ]);
  }

  async function confirmCompleteJob() {
    if (!supabase || !session?.user || !inspectionDetail?.id) return;
    const normalizedAmount = completionAmount.trim().replace(/,/g, '');
    if (!normalizedAmount || !/^\d+(\.\d{1,2})?$/.test(normalizedAmount) || !Number.isFinite(Number(normalizedAmount))) {
      Alert.alert('Enter service amount', 'Enter a valid actual service amount in rupees.');
      return;
    }
    if (Number(normalizedAmount) < 0) {
      Alert.alert('Invalid amount', 'Service amount cannot be negative.');
      return;
    }
    setStatusUpdating(true);
    try {
      const now = new Date().toISOString();
      const { data, error } = await supabase.from('inspections').update({
        status: 'completed', completed_at: now, completed_by: session.user.id,
        actual_service_amount: Number(normalizedAmount), payment_received: completionPaymentReceived,
        payment_received_amount: completionPaymentReceived ? Number(normalizedAmount) : null,
        payment_received_at: completionPaymentReceived ? now : null,
        payment_received_by: completionPaymentReceived ? session.user.id : null,
      }).eq('id', inspectionDetail.id).eq('status', 'cleaning_in_progress')
        .select('id,status,completed_at,completed_by,actual_service_amount,payment_received,payment_received_amount,payment_received_at,payment_received_by').maybeSingle();
      if (error) throw error;
      if (!data) throw new Error('The job status was changed elsewhere. Refresh and try again.');
      setInspectionDetail((current: any) => ({ ...current, ...data }));
      setCompletedByName(profile.full_name || 'Current staff member');
      setCompleteJobModalVisible(false);
      await loadInspections();
      Alert.alert('Job completed', `Actual service amount: ${money(Number(normalizedAmount))}\nPayment: ${completionPaymentReceived ? 'Received' : 'Pending'}`);
    } catch (error) {
      Alert.alert('Could not complete job', error instanceof Error ? error.message : 'Unexpected error.');
    } finally { setStatusUpdating(false); }
  }

  function openPaymentReceivedModal() {
    const amountToEdit = inspectionDetail?.payment_received
      ? inspectionDetail?.payment_received_amount
      : (inspectionDetail?.actual_service_amount ?? inspectionDetail?.service_cost);
    setPaymentAmount(String(amountToEdit ?? ''));
    setPaymentModalVisible(true);
  }

  async function markPaymentReceived() {
    if (!supabase || !session?.user || !inspectionDetail?.id || !profile) return;
    const normalizedAmount = paymentAmount.trim().replace(/,/g, '');
    if (!normalizedAmount || !/^\d+(\.\d{1,2})?$/.test(normalizedAmount) || !Number.isFinite(Number(normalizedAmount)) || Number(normalizedAmount) < 0) {
      Alert.alert('Enter payment amount', 'Enter a valid amount received in rupees.');
      return;
    }
    const wasPreviouslyReceived = Boolean(inspectionDetail.payment_received);
    setStatusUpdating(true);
    try {
      const { data, error } = await supabase.rpc('mark_inspection_payment_received', {
        p_inspection_id: inspectionDetail.id,
        p_payment_received_amount: Number(normalizedAmount),
      });
      if (error) throw error;
      if (data?.status !== 'updated') throw new Error(data?.message || 'Payment could not be updated. Refresh the job and try again.');
      const savedAmount = Number(data.payment_received_amount ?? normalizedAmount);
      setInspectionDetail((current: any) => ({
        ...current,
        payment_received: true,
        payment_received_amount: savedAmount,
        payment_received_at: data.payment_received_at,
        payment_received_by: data.payment_received_by,
      }));
      setPaymentModalVisible(false);
      await loadInspections();
      Alert.alert(wasPreviouslyReceived ? 'Payment updated' : 'Payment recorded', `Amount received: ${money(savedAmount)}`);
    } catch (error) {
      Alert.alert('Could not update payment', error instanceof Error ? error.message : 'Unexpected error.');
    } finally { setStatusUpdating(false); }
  }

  async function chooseInspectionPhotos(source: 'camera' | 'library') {
    if (!supabase || !session?.user || !inspectionDetail?.id) return;
    try {
      const permission = source === 'camera'
        ? await ImagePicker.requestCameraPermissionsAsync()
        : await ImagePicker.requestMediaLibraryPermissionsAsync();
      if (!permission.granted) {
        Alert.alert('Permission required', `Allow ${source === 'camera' ? 'camera' : 'photo library'} access to add inspection photos.`);
        return;
      }
      const result = source === 'camera'
        ? await ImagePicker.launchCameraAsync({ mediaTypes: ['images'], quality: 1 })
        : await ImagePicker.launchImageLibraryAsync({ mediaTypes: ['images'], allowsMultipleSelection: true, selectionLimit: 5, quality: 1 });
      if (result.canceled || !result.assets?.length) return;
      setPhotoUploading(true);
      const uploaded: any[] = [];
      for (const asset of result.assets) {
        // Resize to a practical inspection-photo resolution and encode as JPEG.
        // This preserves visible DPF damage while substantially reducing storage.
        const compressed = await ImageManipulator.manipulateAsync(
          asset.uri,
          [{ resize: { width: 1600 } }],
          { compress: 0.78, format: ImageManipulator.SaveFormat.JPEG }
        );
        // Expo's local-file fetch can return a tiny/empty ArrayBuffer on some
        // React Native runtimes. Read the actual file as base64 via Expo FileSystem
        // and convert it to binary before uploading to Supabase Storage.
        const base64 = await FileSystem.readAsStringAsync(compressed.uri, {
          encoding: FileSystem.EncodingType.Base64,
        });
        const bytes = base64ToUint8Array(base64);
        if (bytes.length < 1024) {
          throw new Error(`The processed photo is unexpectedly small (${bytes.length} bytes). Please retake the photo and try again.`);
        }
        if (bytes[0] !== 0xff || bytes[1] !== 0xd8 || bytes[2] !== 0xff) {
          throw new Error('The processed image is not a valid JPEG. Please try another photo.');
        }
        const photoId = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
        const storagePath = `inspections/${inspectionDetail.id}/photos/${photoId}.jpg`;
        const { error: uploadError } = await supabase.storage.from('inspection-files').upload(storagePath, bytes, {
          contentType: 'image/jpeg', upsert: false,
        });
        if (uploadError) throw uploadError;
        const { data: savedPhoto, error: insertError } = await supabase.from('inspection_photos').insert({
          inspection_id: inspectionDetail.id,
          storage_path: storagePath,
          photo_type: photoCategory,
          uploaded_by: session.user.id,
        }).select('id,inspection_id,storage_path,photo_type,created_at').single();
        if (insertError) {
          await supabase.storage.from('inspection-files').remove([storagePath]);
          throw insertError;
        }
        const { data: signedPhoto, error: signedError } = await supabase.storage.from('inspection-files').createSignedUrl(storagePath, 60 * 60);
        if (signedError) throw signedError;
        uploaded.push({ ...savedPhoto, signedUrl: signedPhoto?.signedUrl || null });
      }
      setInspectionPhotos(current => [...uploaded, ...current]);
      Alert.alert('Photos uploaded', `${uploaded.length} inspection photo(s) added.`);
    } catch (error) {
      Alert.alert('Photo upload failed', error instanceof Error ? error.message : 'Unexpected error.');
    } finally {
      setPhotoUploading(false);
    }
  }

  function promptAddInspectionPhotos() {
    Alert.alert('Add inspection photos', 'Choose how you want to add photos.', [
      { text: 'Take photo', onPress: () => chooseInspectionPhotos('camera') },
      { text: 'Choose from gallery', onPress: () => chooseInspectionPhotos('library') },
      { text: 'Cancel', style: 'cancel' },
    ]);
  }

  async function getSignedDocumentUrl(row: InspectionRow) {
    if (!supabase) throw new Error('Supabase is not configured.');

    const { data: document, error } = await supabase
      .from('documents')
      .select('storage_path')
      .eq('inspection_id', row.id)
      .eq('document_type', 'customer_approval_report')
      .order('generated_at', { ascending: false })
      .limit(1)
      .maybeSingle();

    if (error) throw error;
    if (!document?.storage_path) {
      throw new Error('Signed customer document not found.');
    }

    const { data, error: urlError } = await supabase
      .storage
      .from('inspection-files')
      .createSignedUrl(document.storage_path, 60 * 60);

    if (urlError) throw urlError;
    if (!data?.signedUrl) throw new Error('Could not generate PDF link.');

    return data.signedUrl;
  }

  async function openSignedDocument(row: InspectionRow) {
    setDocumentOpeningId(row.id);
    try {
      const url = await getSignedDocumentUrl(row);
      await Linking.openURL(url);
    } catch (error) {
      Alert.alert('Could not open PDF', error instanceof Error ? error.message : 'Unexpected error.');
    } finally {
      setDocumentOpeningId(null);
    }
  }

  async function downloadSignedDocument(row: InspectionRow) {
    setDocumentOpeningId(row.id);
    try {
      const url = await getSignedDocumentUrl(row);
      const fileName = `DPF-Customer-Approval-${row.id.slice(0, 8)}.pdf`;

      const download = await FileSystem.downloadAsync(
        url,
        `${FileSystem.cacheDirectory}${fileName}`
      );

      if (Platform.OS === 'android') {
        const permission = await FileSystem.StorageAccessFramework.requestDirectoryPermissionsAsync();

        if (!permission.granted) {
          Alert.alert('Download cancelled', 'Folder permission was not granted.');
          return;
        }

        const base64 = await FileSystem.readAsStringAsync(download.uri, {
          encoding: FileSystem.EncodingType.Base64,
        });

        const destination = await FileSystem.StorageAccessFramework.createFileAsync(
          permission.directoryUri,
          fileName,
          'application/pdf'
        );

        await FileSystem.writeAsStringAsync(destination, base64, {
          encoding: FileSystem.EncodingType.Base64,
        });

        Alert.alert('Download complete', 'Signed PDF saved successfully.');
      } else {
        await Sharing.shareAsync(download.uri, {
          mimeType: 'application/pdf',
          dialogTitle: 'Save signed customer PDF',
          UTI: 'com.adobe.pdf',
        });
      }
    } catch (error) {
      Alert.alert('Download failed', error instanceof Error ? error.message : 'Unexpected error.');
    } finally {
      setDocumentOpeningId(null);
    }
  }

  async function shareSignedDocument(row: InspectionRow) {
    setDocumentOpeningId(row.id);
    try {
      const url = await getSignedDocumentUrl(row);
      const fileName = `DPF-Customer-Approval-${row.id.slice(0, 8)}.pdf`;

      const download = await FileSystem.downloadAsync(
        url,
        `${FileSystem.cacheDirectory}${fileName}`
      );

      const available = await Sharing.isAvailableAsync();
      if (!available) throw new Error('Sharing is not available on this device.');

      await Sharing.shareAsync(download.uri, {
        mimeType: 'application/pdf',
        dialogTitle: 'Share signed customer PDF',
        UTI: 'com.adobe.pdf',
      });
    } catch (error) {
      Alert.alert('Share failed', error instanceof Error ? error.message : 'Unexpected error.');
    } finally {
      setDocumentOpeningId(null);
    }
  }

  async function editDraftInspection(row: InspectionRow) {
    if (!supabase) return;
    if (row.status !== 'draft') return Alert.alert('Cannot edit', 'Only draft inspections can be edited.');
    try {
      const { data, error } = await supabase.from('inspections')
        .select('id,status,customer_id,vehicle_id,differential_pressure,soot_reading,ash_reading,fault_codes,findings,recommendation,service_cost,customers(id,full_name,phone,email),vehicles(id,registration_number,make,model,manufacturing_year,vin,odometer_km)')
        .eq('id', row.id).eq('status', 'draft').single();
      if (error) throw error;
      const customer = data.customers as unknown as { id: string; full_name: string; phone: string; email: string | null };
      const vehicle = data.vehicles as unknown as { id: string; registration_number: string; make: string | null; model: string | null; manufacturing_year: number | null; vin: string | null; odometer_km: number | null };
      setEditingInspectionId(data.id);
      setSelectedCustomerId(customer.id); setCustomerName(customer.full_name); setPhone(customer.phone); setEmail(customer.email || '');
      setSelectedVehicleId(vehicle.id); setRegistration(vehicle.registration_number); setMake(vehicle.make || ''); setModel(vehicle.model || ''); setYear(vehicle.manufacturing_year ? String(vehicle.manufacturing_year) : ''); setVin(vehicle.vin || ''); setMileage(vehicle.odometer_km != null ? String(vehicle.odometer_km) : '');
      setPressure(data.differential_pressure || ''); setSoot(data.soot_reading || ''); setAsh(data.ash_reading || ''); setFaultCodes(data.fault_codes || '');
      const findings = (data.findings || '').split('\n').filter(Boolean);
      setSelectedFindings(findings.filter((item: string) => PREDEFINED_FINDINGS.includes(item)));
      setOtherFinding(findings.filter((item: string) => !PREDEFINED_FINDINGS.includes(item)).map((item: string) => item.startsWith('Other: ') ? item.slice(7) : item).join('\n'));
      setRecommendation(data.recommendation || ''); setServiceCost(data.service_cost != null ? String(data.service_cost) : '');
      setCustomerLookupMessage('Editing an existing draft. Customer and vehicle records will not be changed.');
      setVehicleLookupMessage('Editing an existing draft.'); setNeedsVehicleAssociation(false);
      setScreen('new');
    } catch (error) { Alert.alert('Could not open draft', error instanceof Error ? error.message : 'Unexpected error.'); }
  }

  async function chooseNewInspectionPhotos(source: 'camera' | 'library') {
    try {
      const permission = source === 'camera'
        ? await ImagePicker.requestCameraPermissionsAsync()
        : await ImagePicker.requestMediaLibraryPermissionsAsync();
      if (!permission.granted) {
        Alert.alert('Permission required', `Allow ${source === 'camera' ? 'camera' : 'photo library'} access to add inspection photos.`);
        return;
      }
      const result = source === 'camera'
        ? await ImagePicker.launchCameraAsync({ mediaTypes: ['images'], quality: 1 })
        : await ImagePicker.launchImageLibraryAsync({ mediaTypes: ['images'], allowsMultipleSelection: true, selectionLimit: 5, quality: 1 });
      if (result.canceled || !result.assets?.length) return;
      const remaining = Math.max(0, 5 - newInspectionPhotos.length);
      if (!remaining) return Alert.alert('Photo limit reached', 'You can add up to 5 before-cleaning photos when creating an inspection.');
      setNewPhotoPicking(true);
      const prepared: Array<{ id: string; uri: string; fileName?: string }> = [];
      for (const asset of result.assets.slice(0, remaining)) {
        const compressed = await ImageManipulator.manipulateAsync(
          asset.uri,
          [{ resize: { width: 1600 } }],
          { compress: 0.78, format: ImageManipulator.SaveFormat.JPEG }
        );
        prepared.push({ id: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`, uri: compressed.uri, fileName: asset.fileName || undefined });
      }
      setNewInspectionPhotos(current => [...current, ...prepared]);
    } catch (error) {
      Alert.alert('Could not add photos', error instanceof Error ? error.message : 'Unexpected error.');
    } finally {
      setNewPhotoPicking(false);
    }
  }

  function promptAddNewInspectionPhotos() {
    Alert.alert('Add before-cleaning photos', 'Choose how you want to add photos.', [
      { text: 'Take photo', onPress: () => chooseNewInspectionPhotos('camera') },
      { text: 'Choose from gallery', onPress: () => chooseNewInspectionPhotos('library') },
      { text: 'Cancel', style: 'cancel' },
    ]);
  }

  async function uploadNewInspectionPhotos(inspectionId: string) {
    if (!supabase || !session?.user || !newInspectionPhotos.length) return { uploaded: 0, failed: [] as typeof newInspectionPhotos };
    let uploaded = 0;
    const failed: typeof newInspectionPhotos = [];
    for (const photo of newInspectionPhotos) {
      let storagePath = '';
      try {
        const base64 = await FileSystem.readAsStringAsync(photo.uri, { encoding: FileSystem.EncodingType.Base64 });
        const bytes = base64ToUint8Array(base64);
        if (bytes.length < 1024 || bytes[0] !== 0xff || bytes[1] !== 0xd8 || bytes[2] !== 0xff) {
          throw new Error('The processed photo is not a valid JPEG.');
        }
        storagePath = `inspections/${inspectionId}/photos/${photo.id}.jpg`;
        const { error: uploadError } = await supabase.storage.from('inspection-files').upload(storagePath, bytes, { contentType: 'image/jpeg', upsert: false });
        if (uploadError) throw uploadError;
        const { error: insertError } = await supabase.from('inspection_photos').insert({
          inspection_id: inspectionId,
          storage_path: storagePath,
          photo_type: 'before',
          uploaded_by: session.user.id,
        });
        if (insertError) {
          await supabase.storage.from('inspection-files').remove([storagePath]);
          throw insertError;
        }
        uploaded += 1;
      } catch (error) {
        console.warn('Before-cleaning photo upload failed', error);
        failed.push(photo);
      }
    }
    return { uploaded, failed };
  }

  async function saveInspection(sendToWhatsApp = false) {
    if (!customerName.trim() || !phone.trim() || !registration.trim()) return Alert.alert('Required details', 'Enter customer name, phone number and vehicle registration.');
    if (!supabase || !session?.user) return Alert.alert('Sign in required', 'Please sign in before saving.');
    if (year && (!/^\d{4}$/.test(year) || Number(year) < 1950 || Number(year) > 2100)) return Alert.alert('Invalid year', 'Enter a valid four-digit year.');
    if (mileage && (!/^\d+$/.test(mileage) || Number(mileage) < 0)) return Alert.alert('Invalid mileage', 'Enter a non-negative whole number.');
    if (!serviceCost.trim()) return Alert.alert('Service amount required', 'Enter the service amount before saving the inspection.');
    if (serviceCost && (!/^\d+(\.\d{1,2})?$/.test(serviceCost) || Number(serviceCost) < 0)) return Alert.alert('Invalid cost', 'Enter a valid amount.');
    setSaving(true);
    try {
      if (editingInspectionId) {
        const findingsText = [...selectedFindings, ...(otherFinding.trim() ? [`Other: ${otherFinding.trim()}`] : [])].join('\n');
        const { error } = await supabase.from('inspections').update({
          differential_pressure: pressure.trim() || null, soot_reading: soot.trim() || null,
          ash_reading: ash.trim() || null, fault_codes: faultCodes.trim() || null,
          findings: findingsText || null, recommendation: recommendation.trim() || null,
          service_cost: serviceCost ? Number(serviceCost) : null,
        }).eq('id', editingInspectionId).eq('status', 'draft');
        if (error) throw error;
        const photoResult = await uploadNewInspectionPhotos(editingInspectionId);
        setNewInspectionPhotos([]);
        if (sendToWhatsApp && photoResult.failed.length) {
          Alert.alert('Draft updated — approval not sent', `${photoResult.uploaded} photo(s) uploaded; ${photoResult.failed.length} photo(s) failed. Add the missing photos from inspection details, then send approval from History.`);
        } else if (sendToWhatsApp) {
          try {
            await sendApprovalLinkForInspection(editingInspectionId, customerName.trim(), phone.trim());
            Alert.alert('Draft updated — WhatsApp opened', `${photoResult.uploaded} photo(s) uploaded. Review the customer approval message in WhatsApp and tap Send.`);
          } catch (sendError) {
            Alert.alert('Draft updated, but approval was not sent', sendError instanceof Error ? sendError.message : 'Could not open WhatsApp approval. You can send it from History.');
          }
        } else {
          Alert.alert('Draft updated', photoResult.failed.length
            ? `Your draft was saved. ${photoResult.uploaded} photo(s) uploaded; ${photoResult.failed.length} could not upload. You can add them later from inspection details.`
            : `Your draft and ${photoResult.uploaded} photo(s) were saved.`);
        }
        setEditingInspectionId(null);
        setCustomerName(''); setPhone(''); setEmail(''); setSelectedCustomerId(null); setCustomerLookupMessage(''); setRegistration(''); setSelectedVehicleId(null); setVehicleLookupMessage(''); setVehicleAssociationCustomerName(''); setNeedsVehicleAssociation(false); setMake(''); setModel(''); setYear(''); setVin(''); setMileage(''); setPressure(''); setSoot(''); setAsh(''); setFaultCodes(''); setSelectedFindings([]); setOtherFinding(''); setRecommendation('DPF cleaning recommended'); setServiceCost('');
        await loadInspections(); setScreen('history');
        return;
      }
      let customerId = selectedCustomerId;
      if (!customerId) {
        const normalizedPhone = normalizePhone(phone);
        const { data: existingCustomer, error: searchError } = await supabase.from('customers').select('id,full_name,email').eq('phone', normalizedPhone).maybeSingle();
        if (searchError) throw searchError;
        if (existingCustomer) {
          customerId = existingCustomer.id;
          setSelectedCustomerId(customerId);
        } else {
          const { data: customer, error: customerError } = await supabase.from('customers').insert({ full_name: customerName.trim(), phone: normalizedPhone, email: email.trim() || null, created_by: session.user.id }).select('id').single();
          if (customerError) throw customerError;
          customerId = customer.id;
        }
      }

      if (needsVehicleAssociation) {
        throw new Error('This vehicle is currently associated with another customer. Tap “Associate vehicle with this customer” before saving the inspection.');
      }

      let vehicleId = selectedVehicleId;
      const normalizedRegistration = normalizeRegistration(registration);
      if (!vehicleId) {
        const { data: existingVehicle, error: vehicleSearchError } = await supabase
          .from('vehicles')
          .select('id,customer_id')
          .ilike('registration_number', normalizedRegistration)
          .maybeSingle();
        if (vehicleSearchError) throw vehicleSearchError;

        if (existingVehicle) {
          const { data: currentAssociation, error: historyError } = await supabase
            .from('vehicle_customer_history')
            .select('customer_id')
            .eq('vehicle_id', existingVehicle.id)
            .is('valid_to', null)
            .maybeSingle();
          if (historyError) throw historyError;

          const associatedCustomerId = currentAssociation?.customer_id ?? existingVehicle.customer_id;
          if (associatedCustomerId && associatedCustomerId !== customerId) {
            throw new Error('This vehicle is associated with another customer. Search the vehicle first and confirm its reassignment before saving.');
          }
          vehicleId = existingVehicle.id;

          // Backfill a history row if this is a legacy vehicle without one.
          if (!currentAssociation) {
            const { error: historyInsertError } = await supabase
              .from('vehicle_customer_history')
              .insert({
                vehicle_id: vehicleId,
                customer_id: customerId,
                relationship_type: 'customer_association',
                created_by: session.user.id,
              });
            if (historyInsertError) throw historyInsertError;
          }
        } else {
          const { data: vehicle, error: vehicleError } = await supabase
            .from('vehicles')
            .insert({
              customer_id: customerId,
              registration_number: normalizedRegistration,
              make: make.trim() || null,
              model: model.trim() || null,
              manufacturing_year: year ? Number(year) : null,
              vin: vin.trim() || null,
              odometer_km: mileage ? Number(mileage) : null,
            })
            .select('id')
            .single();
          if (vehicleError) throw vehicleError;
          vehicleId = vehicle.id;

          // Every newly created vehicle starts with an initial history association.
          const { error: historyInsertError } = await supabase
            .from('vehicle_customer_history')
            .insert({
              vehicle_id: vehicleId,
              customer_id: customerId,
              relationship_type: 'customer_association',
              created_by: session.user.id,
            });
          if (historyInsertError) throw historyInsertError;
        }
      }

      const findingsText = [...selectedFindings, ...(otherFinding.trim() ? [`Other: ${otherFinding.trim()}`] : [])].join('\n');
      const { data: inspection, error: inspectionError } = await supabase.from('inspections').insert({ customer_id: customerId, vehicle_id: vehicleId, created_by: session.user.id, status: 'draft', differential_pressure: pressure.trim() || null, soot_reading: soot.trim() || null, ash_reading: ash.trim() || null, fault_codes: faultCodes.trim() || null, findings: findingsText || null, recommendation: recommendation.trim() || null, service_cost: serviceCost ? Number(serviceCost) : null, currency_code: 'INR' }).select('id').single();
      if (inspectionError) throw inspectionError;
      const photoResult = await uploadNewInspectionPhotos(inspection.id);
      setNewInspectionPhotos([]);
      if (sendToWhatsApp && photoResult.failed.length) {
        Alert.alert('Inspection saved — approval not sent', `${photoResult.uploaded} photo(s) uploaded; ${photoResult.failed.length} photo(s) failed. Add the missing photos from inspection details, then send approval from History.`);
      } else if (sendToWhatsApp) {
        try {
          await sendApprovalLinkForInspection(inspection.id, customerName.trim(), phone.trim());
          Alert.alert('Inspection saved — WhatsApp opened', `${photoResult.uploaded} before-cleaning photo(s) uploaded. Review the customer approval message in WhatsApp and tap Send.`);
        } catch (sendError) {
          Alert.alert('Inspection saved, but approval was not sent', sendError instanceof Error ? sendError.message : 'Could not open WhatsApp approval. You can send it from History.');
        }
      } else {
        Alert.alert('Inspection saved', photoResult.failed.length
          ? `Draft reference: ${inspection.id.slice(0, 8).toUpperCase()}\n${photoResult.uploaded} photo(s) uploaded. ${photoResult.failed.length} photo(s) could not upload; you can add them later from inspection details.`
          : `Draft reference: ${inspection.id.slice(0, 8).toUpperCase()}\n${photoResult.uploaded} before-cleaning photo(s) uploaded.`);
      }
      setCustomerName(''); setPhone(''); setEmail(''); setSelectedCustomerId(null); setCustomerLookupMessage(''); setRegistration(''); setSelectedVehicleId(null); setVehicleLookupMessage(''); setVehicleAssociationCustomerName(''); setNeedsVehicleAssociation(false); setMake(''); setModel(''); setYear(''); setVin(''); setMileage(''); setPressure(''); setSoot(''); setAsh(''); setFaultCodes(''); setSelectedFindings([]); setOtherFinding(''); setRecommendation('DPF cleaning recommended'); setServiceCost('');
      await loadInspections(); setScreen('history');
    } catch (e: unknown) { Alert.alert('Could not save inspection', e instanceof Error ? e.message : 'Unexpected error.'); }
    finally { setSaving(false); }
  }

  if (booting || (session && profileLoading)) return <SafeAreaView style={styles.splashScreen}><StatusBar style="light" /><View style={styles.splashContent}><Image source={require('./assets/dpf-pro-clean-logo.png')} style={styles.splashLogo} resizeMode="contain" accessibilityLabel="DPF Pro Clean Services business logo" /><ActivityIndicator size="large" color="#18BFFF" style={styles.splashSpinner} /><Text style={styles.splashTitle}>DPF CARE</Text><Text style={styles.splashSubtitle}>Professional DPF Cleaning Solutions</Text><Text style={styles.splashLoadingText}>Loading DPF Care…</Text></View></SafeAreaView>;
  if (configError || !supabase) return <SafeAreaView style={styles.safe}><StatusBar style="light" /><Header /><View style={styles.content}><Text style={styles.pageTitle}>Configuration required</Text><Text style={styles.subtitle}>{configError}</Text></View></SafeAreaView>;
  if (!session) return (
    <SafeAreaView style={styles.safe}>
      <StatusBar style="light" />
      <Header />
      <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
        <ScrollView
          style={{ flex: 1 }}
          contentContainerStyle={styles.loginContent}
          keyboardShouldPersistTaps="handled"
          keyboardDismissMode="on-drag"
          automaticallyAdjustKeyboardInsets={Platform.OS === 'ios'}
          showsVerticalScrollIndicator={false}
        >
          <Text style={styles.pageTitle}>Welcome back</Text>
          <Text style={styles.subtitle}>Sign in to manage DPF inspections.</Text>
          <View style={styles.loginFieldWrap}>
            <Field label="Email" value={loginEmail} onChangeText={setLoginEmail} placeholder="you@example.com" keyboardType="email-address" autoCapitalize="none" />
          </View>
          <View style={styles.loginFieldWrap}>
            <Field label="Password" value={loginPassword} onChangeText={setLoginPassword} secureTextEntry autoCapitalize="none" />
          </View>
          <Pressable style={[styles.button, styles.loginButton, loginLoading && styles.disabled]} onPress={() => { Keyboard.dismiss(); signIn(); }} disabled={loginLoading}>
            {loginLoading ? <ActivityIndicator color="#fff" /> : <Text style={styles.buttonText}>Sign in</Text>}
          </Pressable>
        </ScrollView>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
  if (!profile || profileError) return <SafeAreaView style={styles.safe}><StatusBar style="light" /><Header /><View style={styles.content}><Text style={styles.pageTitle}>Profile setup required</Text><Text style={styles.subtitle}>{profileError}</Text><Pressable style={styles.secondaryButton} onPress={signOut}><Text style={styles.secondaryText}>Sign out</Text></Pressable></View></SafeAreaView>;

  const counts = { total: rows.length, draft: rows.filter(x => x.status === 'draft').length, pending: rows.filter(x => x.status === 'approval_pending').length, approved: rows.filter(x => x.status === 'approved').length, cleaning: rows.filter(x => x.status === 'cleaning_in_progress').length, completed: rows.filter(x => x.status === 'completed').length, rejected: rows.filter(x => x.status === 'rejected').length, expired: rows.filter(x => x.status === 'expired').length };
  function openStatusHistory(status: string) {
    setInspectionSearch(''); setDateFrom(''); setDateTo(''); setStatusFilter(status); setPaymentFilter('all'); setScreen('history');
  }
  function openPendingPaymentHistory() {
    setInspectionSearch(''); setDateFrom(''); setDateTo(''); setStatusFilter('completed'); setPaymentFilter('pending'); setScreen('history');
  }
  const now = new Date();
  const todayStart = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const weekStart = new Date(todayStart); weekStart.setDate(todayStart.getDate() - ((todayStart.getDay() + 6) % 7));
  const monthStart = new Date(now.getFullYear(), now.getMonth(), 1);
  const lastMonthStart = new Date(now.getFullYear(), now.getMonth() - 1, 1);
  const yearStart = new Date(now.getFullYear(), 0, 1);
  const quoteRanges = {
    today: { start: todayStart, end: new Date(todayStart.getTime() + 86400000) },
    week: { start: weekStart, end: new Date(todayStart.getTime() + 86400000) },
    month: { start: monthStart, end: new Date(todayStart.getTime() + 86400000) },
    lastMonth: { start: lastMonthStart, end: monthStart },
    year: { start: yearStart, end: new Date(todayStart.getTime() + 86400000) },
  };
  const selectedQuoteRange = quoteRanges[quotePeriod];
  const quoteRows = rows.filter(row => {
    const created = new Date(row.created_at);
    return created >= selectedQuoteRange.start && created < selectedQuoteRange.end;
  });
  const quotedValue = quoteRows.reduce((sum, row) => sum + (row.service_cost == null ? 0 : Number(row.service_cost)), 0);
  const completedInPeriod = rows.filter(row => {
    if (row.status !== 'completed' || !row.completed_at) return false;
    const completedDate = new Date(row.completed_at);
    return completedDate >= selectedQuoteRange.start && completedDate < selectedQuoteRange.end;
  });
  const revenueGenerated = completedInPeriod.reduce((sum, row) => sum + (row.payment_received ? Number(row.payment_received_amount ?? row.actual_service_amount ?? 0) : 0), 0);
  const pendingCollection = completedInPeriod.reduce((sum, row) => sum + (!row.payment_received ? Number(row.actual_service_amount || 0) : 0), 0);
  const quotePeriodLabel = ({ today: 'Today', week: 'This week', month: 'This month', lastMonth: 'Last month', year: 'This year' } as const)[quotePeriod];
  const months = Array.from({ length: 6 }, (_, index) => {
    const date = new Date(); date.setDate(1); date.setMonth(date.getMonth() - (5 - index));
    const key = `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}`;
    return { key, label: date.toLocaleDateString('en-IN', { month: 'short' }), count: rows.filter(row => row.created_at.slice(0, 7) === key).length };
  });
  const maxMonthlyCount = Math.max(1, ...months.map(month => month.count));
  const normalizedSearch = inspectionSearch.trim().toLowerCase();
  const filteredRows = rows.filter(row => {
    const searchable = [row.customers?.full_name, row.customers?.phone, row.vehicles?.registration_number, row.vehicles?.make, row.vehicles?.model].filter(Boolean).join(' ').toLowerCase();
    const recordDate = row.created_at.slice(0, 10);
    return (!normalizedSearch || searchable.includes(normalizedSearch))
      && (statusFilter === 'all' || row.status === statusFilter)
      && (paymentFilter === 'all' || (row.status === 'completed' && (paymentFilter === 'pending' ? !row.payment_received : !!row.payment_received)))
      && (!dateFrom || recordDate >= dateFrom)
      && (!dateTo || recordDate <= dateTo);
  });
  return <SafeAreaView style={styles.safe}><StatusBar style="light" /><Header />
    <View style={styles.topBar}><Text style={styles.topWelcome}>Hello, {profile.full_name}</Text><Pressable onPress={signOut}><Text style={styles.signOutText}>Sign out</Text></Pressable></View>
    <View style={styles.tabs}><Tab label="Dashboard" active={screen === 'dashboard'} onPress={() => setScreen('dashboard')} /><Tab label="New inspection" active={screen === 'new'} onPress={() => setScreen('new')} /><Tab label="History" active={screen === 'history'} onPress={() => { setScreen('history'); loadInspections(); }} />{profile.role === 'owner' && <Tab label="Users" active={screen === 'users'} onPress={() => { setScreen('users'); loadManagedUsers(); }} />}</View>
    {screen === 'dashboard' && <ScrollView contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled" keyboardDismissMode={Platform.OS === 'ios' ? 'interactive' : 'on-drag'}><View style={styles.titleRow}><View><Text style={styles.pageTitle}>Dashboard</Text><Text style={styles.subtitle}>Your inspection overview</Text></View><Pressable onPress={loadInspections} style={styles.refresh}><Text style={styles.refreshText}>Refresh</Text></Pressable></View>
      <Text style={styles.dashboardHint}>Tap a status card to show matching jobs. Tap an individual job to expand or collapse its progress and actions.</Text>
      <View style={styles.statsGrid}>
        <Stat label="Total inspections" value={counts.total} onPress={() => setExpandedDashboardStatus(current => current === 'all' ? null : 'all')} />
        <Stat label="Draft" value={counts.draft} onPress={() => setExpandedDashboardStatus(current => current === 'draft' ? null : 'draft')} />
        <Stat label="Pending approval" value={counts.pending} onPress={() => setExpandedDashboardStatus(current => current === 'approval_pending' ? null : 'approval_pending')} />
        <Stat label="Approved" value={counts.approved} onPress={() => setExpandedDashboardStatus(current => current === 'approved' ? null : 'approved')} />
        <Stat label="Cleaning in progress" value={counts.cleaning} onPress={() => setExpandedDashboardStatus(current => current === 'cleaning_in_progress' ? null : 'cleaning_in_progress')} />
        <Stat label="Completed" value={counts.completed} onPress={() => setExpandedDashboardStatus(current => current === 'completed' ? null : 'completed')} />
        <Stat label="Rejected" value={counts.rejected} onPress={() => setExpandedDashboardStatus(current => current === 'rejected' ? null : 'rejected')} />
        <Stat label="Expired" value={counts.expired} onPress={() => setExpandedDashboardStatus(current => current === 'expired' ? null : 'expired')} />
      </View>
      {expandedDashboardStatus !== null && <View style={styles.expandedJobsPanel}>
        <View style={styles.expandedJobsHeader}>
          <View><Text style={styles.expandedJobsTitle}>{({ all: 'All inspections', draft: 'Draft inspections', approval_pending: 'Pending customer approval', approved: 'Customer approved', cleaning_in_progress: 'Cleaning in progress', completed: 'Completed jobs', rejected: 'Rejected jobs', expired: 'Expired approvals' } as Record<string, string>)[expandedDashboardStatus] || 'Inspections'}</Text><Text style={styles.expandedJobsCount}>{rows.filter(item => expandedDashboardStatus === 'all' || item.status === expandedDashboardStatus).length} job(s) in the latest loaded records</Text></View>
          <Pressable onPress={() => setExpandedDashboardStatus(null)} style={styles.collapseJobs}><Text style={styles.collapseJobsText}>Close ✕</Text></Pressable>
        </View>
        {rows.filter(item => expandedDashboardStatus === 'all' || item.status === expandedDashboardStatus).length === 0
          ? <Text style={styles.empty}>No jobs in this status.</Text>
          : rows.filter(item => expandedDashboardStatus === 'all' || item.status === expandedDashboardStatus).slice(0, 20).map(row => <InspectionCard key={`expanded-${row.id}`} row={row} onSendApproval={() => sendApprovalLink(row)} sending={approvalSendingId === row.id} onViewDocument={() => openSignedDocument(row)} onDownloadDocument={() => downloadSignedDocument(row)} onShareDocument={() => shareSignedDocument(row)} onEditDraft={() => editDraftInspection(row)} onViewDetails={() => openInspectionDetails(row)} openingDocument={documentOpeningId === row.id} />)}
        {rows.filter(item => expandedDashboardStatus === 'all' || item.status === expandedDashboardStatus).length > 20 && <Text style={styles.findingHint}>Showing the first 20 matching jobs. Open History for the full filtered list.</Text>}
        <Pressable style={styles.documentButton} onPress={() => openStatusHistory(expandedDashboardStatus)}><Text style={styles.documentButtonText}>Open full filtered history</Text></Pressable>
      </View>}
      <View style={styles.analyticsCard}><Text style={styles.analyticsTitle}>REVENUE GENERATED · PAYMENT RECEIVED</Text><Text style={styles.analyticsAmount}>{money(revenueGenerated)}</Text><Text style={styles.analyticsHint}>{quotePeriodLabel} · {completedInPeriod.filter(row => row.payment_received).length} completed jobs with payment received.</Text><Text style={[styles.analyticsTitle, { marginTop: 14 }]}>PENDING COLLECTION</Text><Text style={styles.analyticsAmount}>{money(pendingCollection)}</Text><Text style={styles.analyticsHint}>{completedInPeriod.filter(row => !row.payment_received).length} completed jobs awaiting payment.</Text><Pressable onPress={openPendingPaymentHistory} style={[styles.documentButton, { marginTop: 10 }]}><Text style={styles.documentButtonText}>View pending payments</Text></Pressable><View style={styles.quotePeriodChips}>{[{ label: 'Today', value: 'today' }, { label: 'This week', value: 'week' }, { label: 'This month', value: 'month' }, { label: 'Last month', value: 'lastMonth' }, { label: 'This year', value: 'year' }].map(option => <Pressable key={option.value} onPress={() => setQuotePeriod(option.value as typeof quotePeriod)} style={[styles.filterChip, quotePeriod === option.value && styles.filterChipActive]}><Text style={[styles.filterChipText, quotePeriod === option.value && styles.filterChipTextActive]}>{option.label}</Text></Pressable>)}</View></View>
      <View style={styles.analyticsCard}><Text style={styles.analyticsTitle}>SERVICE AMOUNT RECORDED</Text><Text style={styles.analyticsAmount}>{money(quotedValue)}</Text><Text style={styles.analyticsHint}>{quotePeriodLabel} · {quoteRows.length} inspections with a service amount recorded. This is not the same as collected revenue.</Text><View style={styles.quotePeriodChips}>{[{ label: 'Today', value: 'today' }, { label: 'This week', value: 'week' }, { label: 'This month', value: 'month' }, { label: 'Last month', value: 'lastMonth' }, { label: 'This year', value: 'year' }].map(option => <Pressable key={option.value} onPress={() => setQuotePeriod(option.value as typeof quotePeriod)} style={[styles.filterChip, quotePeriod === option.value && styles.filterChipActive]}><Text style={[styles.filterChipText, quotePeriod === option.value && styles.filterChipTextActive]}>{option.label}</Text></Pressable>)}</View></View>
      <View style={styles.analyticsCard}><Text style={styles.analyticsTitle}>INSPECTIONS – LAST 6 MONTHS</Text>{months.map(month => <View key={month.key} style={styles.monthRow}><Text style={styles.monthLabel}>{month.label}</Text><View style={styles.monthTrack}><View style={[styles.monthBar, { width: `${(month.count / maxMonthlyCount) * 100}%` }]} /></View><Text style={styles.monthCount}>{month.count}</Text></View>)}</View>
      <View style={styles.analyticsCard}><Text style={styles.analyticsTitle}>STATUS BREAKDOWN</Text><View style={styles.statusBreakdown}><Text style={styles.statusBreakdownText}>Draft {counts.draft}</Text><Text style={styles.statusBreakdownText}>Pending {counts.pending}</Text><Text style={styles.statusBreakdownText}>Approved {counts.approved}</Text><Text style={styles.statusBreakdownText}>Cleaning {counts.cleaning}</Text><Text style={styles.statusBreakdownText}>Completed {counts.completed}</Text><Text style={styles.statusBreakdownText}>Rejected {counts.rejected}</Text><Text style={styles.statusBreakdownText}>Expired {counts.expired}</Text></View></View>
      <Text style={styles.analyticsFootnote}>Analytics are calculated from the latest 1,000 inspections loaded by the app. Refresh to update.</Text>
      <Text style={styles.section}>RECENT INSPECTIONS</Text>{listLoading ? <ActivityIndicator color="#16B8A6" /> : rows.slice(0, 5).map(row => <InspectionCard key={row.id} row={row} onSendApproval={() => sendApprovalLink(row)} sending={approvalSendingId === row.id} onViewDocument={() => openSignedDocument(row)} onDownloadDocument={() => downloadSignedDocument(row)} onShareDocument={() => shareSignedDocument(row)} onEditDraft={() => editDraftInspection(row)} onViewDetails={() => openInspectionDetails(row)} openingDocument={documentOpeningId === row.id} />)}{!rows.length && !listLoading && <Text style={styles.empty}>No inspections yet. Create your first inspection.</Text>}
      <Pressable style={styles.button} onPress={() => setScreen('new')}><Text style={styles.buttonText}>＋ Create new inspection</Text></Pressable>
    </ScrollView>}
    {screen === 'history' && <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === 'ios' ? 'padding' : 'height'}><ScrollView contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled" keyboardDismissMode={Platform.OS === 'ios' ? 'interactive' : 'on-drag'} automaticallyAdjustKeyboardInsets={Platform.OS === 'ios'}><View style={styles.titleRow}><View><Text style={styles.pageTitle}>Inspection history</Text><Text style={styles.subtitle}>{filteredRows.length} of {rows.length} records</Text></View><Pressable onPress={loadInspections} style={styles.refresh}><Text style={styles.refreshText}>Refresh</Text></Pressable></View>
      <View style={styles.filterPanel}><Text style={styles.label}>Search customer, phone or vehicle number</Text><TextInput value={inspectionSearch} onChangeText={setInspectionSearch} placeholder="Enter name, mobile or registration" autoCapitalize="none" autoCorrect={false} style={styles.input} placeholderTextColor="#8793A3" />
        <Text style={[styles.label, { marginTop: 12 }]}>Filter by status</Text><View style={styles.filterChips}>{[{label:'All',value:'all'},{label:'Draft',value:'draft'},{label:'Inspection done',value:'inspection_completed'},{label:'Pending',value:'approval_pending'},{label:'Approved',value:'approved'},{label:'Cleaning',value:'cleaning_in_progress'},{label:'Completed',value:'completed'},{label:'Rejected',value:'rejected'},{label:'Expired',value:'expired'}].map(option => <Pressable key={option.value} onPress={() => setStatusFilter(option.value)} style={[styles.filterChip, statusFilter === option.value && styles.filterChipActive]}><Text style={[styles.filterChipText, statusFilter === option.value && styles.filterChipTextActive]}>{option.label}</Text></Pressable>)}</View>
        <Text style={[styles.label, { marginTop: 12 }]}>Payment status</Text><View style={styles.filterChips}>{[{label:'All payments',value:'all'},{label:'Pending payments',value:'pending'},{label:'Received',value:'received'}].map(option => <Pressable key={option.value} onPress={() => setPaymentFilter(option.value as typeof paymentFilter)} style={[styles.filterChip, paymentFilter === option.value && styles.filterChipActive]}><Text style={[styles.filterChipText, paymentFilter === option.value && styles.filterChipTextActive]}>{option.label}</Text></Pressable>)}</View>
        <Text style={[styles.label, { marginTop: 12 }]}>Date range (YYYY-MM-DD)</Text><View style={styles.row}><View style={{ flex: 1, minWidth: 120 }}><TextInput value={dateFrom} onChangeText={setDateFrom} placeholder="From date" style={styles.input} placeholderTextColor="#8793A3" autoCapitalize="none" /></View><View style={{ flex: 1, minWidth: 120 }}><TextInput value={dateTo} onChangeText={setDateTo} placeholder="To date" style={styles.input} placeholderTextColor="#8793A3" autoCapitalize="none" /></View></View>
        <Pressable onPress={() => { setInspectionSearch(''); setStatusFilter('all'); setPaymentFilter('all'); setDateFrom(''); setDateTo(''); }} style={styles.clearFilters}><Text style={styles.clearFiltersText}>Clear filters</Text></Pressable>
      </View>
      {listLoading ? <ActivityIndicator color="#16B8A6" /> : filteredRows.map(row => <InspectionCard key={row.id} row={row} onSendApproval={() => sendApprovalLink(row)} sending={approvalSendingId === row.id} onViewDocument={() => openSignedDocument(row)} onDownloadDocument={() => downloadSignedDocument(row)} onShareDocument={() => shareSignedDocument(row)} onEditDraft={() => editDraftInspection(row)} onViewDetails={() => openInspectionDetails(row)} openingDocument={documentOpeningId === row.id} />)}{!filteredRows.length && !listLoading && <Text style={styles.empty}>{rows.length ? 'No inspections match your filters.' : 'No inspections found.'}</Text>}</ScrollView></KeyboardAvoidingView>}
    {screen === 'users' && profile.role === 'owner' && <ScrollView contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
      <View style={styles.titleRow}><View><Text style={styles.pageTitle}>User management</Text><Text style={styles.subtitle}>Create and manage owner and technician accounts.</Text></View><Pressable onPress={loadManagedUsers} style={styles.refresh}><Text style={styles.refreshText}>Refresh</Text></Pressable></View>
      <View style={styles.detailCard}>
        <Text style={styles.section}>{editingUserId ? 'EDIT USER' : 'ADD NEW USER'}</Text>
        <Field label="Full name" value={newUserName} onChangeText={setNewUserName} placeholder="Enter full name" />
        <Field label="Login email (owner-provided)" value={newUserEmail} onChangeText={setNewUserEmail} placeholder="user@yourbusiness.com" keyboardType="email-address" autoCapitalize="none" />
        <Field label={editingUserId ? "New password (leave blank to keep current)" : "Temporary password"} value={newUserPassword} onChangeText={setNewUserPassword} placeholder="At least 8 characters" secureTextEntry autoCapitalize="none" />
        <Text style={styles.label}>Account role</Text>
        <View style={styles.rolePicker}>
          <Pressable onPress={() => setNewUserRole('technician')} style={[styles.roleOption, newUserRole === 'technician' && styles.roleOptionActive]}><Text style={[styles.roleOptionText, newUserRole === 'technician' && styles.roleOptionTextActive]}>Technician</Text></Pressable>
          <Pressable onPress={() => setNewUserRole('owner')} style={[styles.roleOption, newUserRole === 'owner' && styles.roleOptionActive]}><Text style={[styles.roleOptionText, newUserRole === 'owner' && styles.roleOptionTextActive]}>Owner</Text></Pressable>
        </View>
        <Text style={styles.helper}>No invitation email is sent. The owner creates the login and shares the credentials securely.</Text>
        <Pressable style={[styles.button, userSaving && styles.disabled]} disabled={userSaving} onPress={saveManagedUser}>{userSaving ? <ActivityIndicator color="#fff" /> : <Text style={styles.buttonText}>{editingUserId ? "Save user changes" : "Create user account"}</Text>}</Pressable>
        {editingUserId && <Pressable style={styles.secondaryButton} onPress={resetUserForm}><Text style={styles.secondaryButtonText}>Cancel editing</Text></Pressable>}
      </View>
      <Text style={styles.section}>EXISTING USERS ({managedUsers.length})</Text>
      {usersLoading ? <ActivityIndicator color="#168F87" style={{ marginTop: 20 }} /> : managedUsers.length === 0 ? <Text style={styles.empty}>No users found.</Text> : managedUsers.map(user => <View key={user.id} style={styles.userCard}>
        <View style={{ flex: 1 }}><Text style={styles.userName}>{user.full_name || 'Unnamed user'}</Text><Text style={styles.userEmail}>{user.email}</Text><View style={styles.userMetaRow}><Text style={styles.userRole}>{user.role === 'owner' ? 'OWNER' : 'TECHNICIAN'}</Text><Text style={[styles.userStatus, user.is_active ? styles.userStatusActive : styles.userStatusInactive]}>{user.is_active ? 'ACTIVE' : 'INACTIVE'}</Text></View></View>
        {user.id !== session?.user.id && <View style={{ gap: 6 }}><Pressable style={styles.userAction} onPress={() => beginEditManagedUser(user)}><Text style={styles.userActionText}>Edit</Text></Pressable><Pressable style={[styles.userAction, !user.is_active && styles.userActionActivate]} onPress={() => changeManagedUserStatus(user)}><Text style={styles.userActionText}>{user.is_active ? 'Deactivate' : 'Activate'}</Text></Pressable></View>}
        {user.id === session?.user.id && <Text style={styles.currentUserLabel}>YOU</Text>}
      </View>)}
      <View style={styles.note}><Text style={styles.noteTitle}>Account security</Text><Text style={styles.noteText}>Only owners can manage users. No invitation emails are sent. Owners create login credentials and share them securely. Deactivated accounts cannot sign in; inspection records remain available.</Text></View>
    </ScrollView>}

    {screen === 'details' && <ScrollView contentContainerStyle={styles.content}>
      <View style={styles.titleRow}><View><Text style={styles.pageTitle}>Inspection details</Text><Text style={styles.subtitle}>Complete job record</Text></View><Pressable onPress={() => setScreen('history')} style={styles.refresh}><Text style={styles.refreshText}>Back</Text></Pressable></View>
      {detailLoading && <ActivityIndicator size="large" color="#16B8A6" />}
      {!!inspectionDetail && <>
        <View style={styles.detailCard}><Text style={styles.section}>CUSTOMER</Text><Text style={styles.detailPrimary}>{inspectionDetail.customers?.full_name || 'Customer unavailable'}</Text><Text style={styles.detailText}>{inspectionDetail.customers?.phone || 'No phone'}{inspectionDetail.customers?.email ? ` · ${inspectionDetail.customers.email}` : ''}</Text>
        <Text style={styles.section}>VEHICLE</Text><Text style={styles.detailPrimary}>{inspectionDetail.vehicles?.registration_number || 'Vehicle unavailable'}</Text><Text style={styles.detailText}>{[inspectionDetail.vehicles?.make, inspectionDetail.vehicles?.model, inspectionDetail.vehicles?.manufacturing_year].filter(Boolean).join(' ') || 'Vehicle details unavailable'}</Text><Text style={styles.detailText}>VIN: {inspectionDetail.vehicles?.vin || 'Not provided'} · Odometer: {inspectionDetail.vehicles?.odometer_km ?? 'Not provided'}</Text>
        <Text style={styles.section}>INSPECTION</Text><Text style={styles.detailText}>Status: {String(inspectionDetail.status).replaceAll('_',' ').toUpperCase()}</Text><Text style={styles.detailText}>Created: {new Date(inspectionDetail.created_at).toLocaleString('en-IN')}</Text><Text style={styles.detailText}>Differential pressure: {inspectionDetail.differential_pressure || 'Not recorded'}</Text>
        <Text style={styles.section}>FINDINGS</Text><Text style={styles.detailText}>{inspectionDetail.findings || 'No findings recorded'}</Text><Text style={styles.section}>SERVICE AMOUNT</Text><Text style={styles.detailPrimary}>{money(inspectionDetail.actual_service_amount ?? inspectionDetail.service_cost)}</Text>
        {inspectionDetail.status === 'completed' && <><Text style={styles.detailText}>Payment status: {inspectionDetail.payment_received ? 'Received' : 'Pending'}</Text>{inspectionDetail.payment_received && inspectionDetail.payment_received_amount != null && <Text style={styles.detailText}>Amount received: {money(inspectionDetail.payment_received_amount)}</Text>}{!!inspectionDetail.payment_received_at && <Text style={styles.detailText}>Payment recorded: {new Date(inspectionDetail.payment_received_at).toLocaleString('en-IN')}</Text>}</>}
        {inspectionDetail.status === 'completed' && <Pressable style={[styles.jobActionPrimary, statusUpdating && styles.disabled]} onPress={openPaymentReceivedModal} disabled={statusUpdating}>{statusUpdating ? <ActivityIndicator color="#fff" /> : <Text style={styles.buttonText}>{inspectionDetail.payment_received ? '✎ Edit Payment' : '✓ Mark Payment Received'}</Text>}</Pressable>}
        <Text style={styles.section}>JOB ACTIONS</Text>
        {inspectionDetail.status === 'approved' && (profile?.role === 'owner' || profile?.role === 'technician') && <View style={styles.jobActionCard}>
          <Text style={styles.jobActionTitle}>Customer approval received</Text>
          <Text style={styles.detailText}>When the technician physically begins the DPF cleaning, tap below to start the job.</Text>
          <Pressable style={[styles.jobActionPrimary, statusUpdating && styles.disabled]} onPress={() => changeJobStatus('cleaning_in_progress')} disabled={statusUpdating}>
            {statusUpdating ? <ActivityIndicator color="#fff" /> : <Text style={styles.buttonText}>▶ Start Cleaning</Text>}
          </Pressable>
        </View>}
        {inspectionDetail.status === 'cleaning_in_progress' && (profile?.role === 'owner' || profile?.role === 'technician') && <View style={styles.jobActionCard}>
          <Text style={styles.jobActionTitle}>Cleaning is in progress</Text>
          <Text style={styles.detailText}>After-cleaning photos are optional. You can complete the job with or without photos.</Text>
          <Pressable style={[styles.jobActionPrimary, statusUpdating && styles.disabled]} onPress={() => changeJobStatus('completed')} disabled={statusUpdating}>
            {statusUpdating ? <ActivityIndicator color="#fff" /> : <Text style={styles.buttonText}>✓ Mark Work Completed</Text>}
          </Pressable>
        </View>}
        {!!inspectionDetail.cleaning_started_at && <Text style={styles.detailText}>Cleaning started: {new Date(inspectionDetail.cleaning_started_at).toLocaleString('en-IN')}{cleaningStartedByName ? ` · By ${cleaningStartedByName}` : ''}</Text>}
        {!!inspectionDetail.completed_at && <Text style={styles.detailText}>Work completed: {new Date(inspectionDetail.completed_at).toLocaleString('en-IN')}{completedByName ? ` · By ${completedByName}` : ''}</Text>}
                <Text style={styles.section}>INSPECTION PHOTOS (OPTIONAL)</Text>
        <Text style={styles.detailText}>Photos are compressed to JPEG (up to 1600 px wide) to reduce storage while keeping inspection details clear.</Text>
        <View style={styles.photoCategoryRow}>
          <Pressable onPress={() => setPhotoCategory('before')} style={[styles.photoCategory, photoCategory === 'before' && styles.photoCategoryActive]}><Text style={[styles.photoCategoryText, photoCategory === 'before' && styles.photoCategoryTextActive]}>Before cleaning</Text></Pressable>
          <Pressable onPress={() => setPhotoCategory('after')} style={[styles.photoCategory, photoCategory === 'after' && styles.photoCategoryActive]}><Text style={[styles.photoCategoryText, photoCategory === 'after' && styles.photoCategoryTextActive]}>After cleaning</Text></Pressable>
        </View>
        <Pressable style={[styles.documentButton, photoUploading && styles.disabled]} onPress={promptAddInspectionPhotos} disabled={photoUploading}>
          {photoUploading ? <ActivityIndicator color="#117D75" /> : <Text style={styles.documentButtonText}>＋ Add photos ({photoCategory === 'before' ? 'Before' : 'After'})</Text>}
        </Pressable>
        {inspectionPhotos.length === 0 ? <Text style={styles.emptyPhotoText}>No photos added. Photos are optional.</Text> : <View style={styles.photoGrid}>
          {inspectionPhotos.map((photo: any) => <Pressable key={photo.id} style={styles.photoTile} onPress={() => setPhotoViewerUrl(photo.signedUrl)}>
            {!!photo.signedUrl && <Image source={{ uri: photo.signedUrl }} style={styles.photoThumb} resizeMode="cover" />}
            <Text style={styles.photoTypeLabel}>{photo.photo_type === 'after' ? 'AFTER' : 'BEFORE'}</Text>
            <Text style={styles.photoDate}>{new Date(photo.created_at).toLocaleDateString('en-IN')}</Text>
          </Pressable>)}
        </View>}
        <Modal visible={!!photoViewerUrl} transparent animationType="fade" onRequestClose={() => setPhotoViewerUrl(null)}>
          <View style={styles.photoViewer}><Pressable style={styles.photoViewerClose} onPress={() => setPhotoViewerUrl(null)}><Text style={styles.photoViewerCloseText}>Close ✕</Text></Pressable>{!!photoViewerUrl && <Image source={{ uri: photoViewerUrl }} style={styles.photoViewerImage} resizeMode="contain" />}</View>
        </Modal>
        <Text style={styles.section}>CUSTOMER APPROVAL</Text><Text style={styles.detailText}>Approval status: {approvalDetail?.status || 'No approval record'}</Text><Text style={styles.detailText}>Customer name confirmed: {approvalDetail?.customer_name_confirmed || 'Not available'}</Text><Text style={styles.detailText}>Accepted at: {approvalDetail?.accepted_at ? new Date(approvalDetail.accepted_at).toLocaleString('en-IN') : 'Not approved'}</Text>
        {!!signatureUrl && <><Text style={styles.label}>Customer signature evidence</Text><Image source={{ uri: signatureUrl }} style={styles.signatureImage} resizeMode="contain" /></>}
        {!!approvalDetail?.accepted_terms_snapshot && <><Text style={styles.label}>Accepted terms snapshot</Text><Text style={styles.detailText}>{typeof approvalDetail.accepted_terms_snapshot === 'string' ? approvalDetail.accepted_terms_snapshot : JSON.stringify(approvalDetail.accepted_terms_snapshot, null, 2)}</Text></>}
        <InspectionTimeline status={inspectionDetail.status} />
        {['approved','cleaning_in_progress','completed'].includes(inspectionDetail.status) && <>
          <Pressable style={styles.documentButton} onPress={() => openSignedDocument({ ...inspectionDetail, customers: inspectionDetail.customers, vehicles: inspectionDetail.vehicles } as InspectionRow)}><Text style={styles.documentButtonText}>View signed customer PDF</Text></Pressable>
          <Pressable style={styles.documentButton} onPress={() => downloadSignedDocument({ ...inspectionDetail, customers: inspectionDetail.customers, vehicles: inspectionDetail.vehicles } as InspectionRow)}><Text style={styles.documentButtonText}>Download PDF</Text></Pressable>
          <Pressable style={styles.documentButton} onPress={() => shareSignedDocument({ ...inspectionDetail, customers: inspectionDetail.customers, vehicles: inspectionDetail.vehicles } as InspectionRow)}><Text style={styles.documentButtonText}>Share PDF</Text></Pressable>
        </>}
      </View></>}
    </ScrollView>}
    {screen === 'new' && <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === 'ios' ? 'padding' : 'height'}><ScrollView contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled" keyboardDismissMode={Platform.OS === 'ios' ? 'interactive' : 'on-drag'} automaticallyAdjustKeyboardInsets={Platform.OS === 'ios'}><Text style={styles.pageTitle}>{editingInspectionId ? 'Edit draft inspection' : 'New inspection'}</Text><Text style={styles.subtitle}>{editingInspectionId ? 'Update the inspection details before sending customer approval.' : 'Capture customer, vehicle and DPF findings.'}</Text>
      <Text style={styles.section}>CUSTOMER DETAILS</Text><Field label="Mobile number *" value={phone} onChangeText={(v) => { setPhone(v); setSelectedCustomerId(null); setCustomerLookupMessage(''); }} keyboardType="phone-pad" /><Pressable style={styles.lookupButton} onPress={lookupCustomer} disabled={customerLookupLoading}>{customerLookupLoading ? <ActivityIndicator color="#117D75" /> : <Text style={styles.lookupButtonText}>Search customer</Text>}</Pressable>{!!customerLookupMessage && <Text style={styles.lookupMessage}>{customerLookupMessage}</Text>}<Field label="Customer name *" value={customerName} onChangeText={setCustomerName} /><Field label="Email (optional)" value={email} onChangeText={setEmail} keyboardType="email-address" autoCapitalize="none" />
      <Text style={styles.section}>VEHICLE DETAILS</Text><Field label="Registration number *" value={registration} onChangeText={(v) => { setRegistration(v.toUpperCase()); setSelectedVehicleId(null); setVehicleLookupMessage(''); }} autoCapitalize="characters" /><Pressable style={styles.lookupButton} onPress={lookupVehicle} disabled={vehicleLookupLoading}>{vehicleLookupLoading ? <ActivityIndicator color="#117D75" /> : <Text style={styles.lookupButtonText}>Search vehicle</Text>}</Pressable>{!!vehicleLookupMessage && <Text style={styles.lookupMessage}>{vehicleLookupMessage}</Text>}{needsVehicleAssociation && <View style={styles.associationNotice}><Text style={styles.associationNoticeTitle}>Existing vehicle association</Text><Text style={styles.associationNoticeText}>Currently associated with: {vehicleAssociationCustomerName}</Text><Pressable style={[styles.associationButton, associationSaving && styles.disabled]} onPress={associateVehicleWithSelectedCustomer} disabled={associationSaving}>{associationSaving ? <ActivityIndicator color="#fff" /> : <Text style={styles.buttonText}>Associate vehicle with this customer</Text>}</Pressable></View>}<View style={styles.row}><View style={{ flex: 1, minWidth: 130 }}><Field label="Make" value={make} onChangeText={setMake} /></View><View style={{ flex: 1, minWidth: 130 }}><Field label="Model" value={model} onChangeText={setModel} /></View></View><View style={styles.row}><View style={{ flex: 1, minWidth: 130 }}><Field label="Year" value={year} onChangeText={setYear} keyboardType="numeric" /></View><View style={{ flex: 1, minWidth: 130 }}><Field label="Odometer (km)" value={mileage} onChangeText={setMileage} keyboardType="numeric" /></View></View><Field label="VIN / chassis number" value={vin} onChangeText={setVin} autoCapitalize="characters" />
      <Text style={styles.section}>DPF INSPECTION</Text><Field label="Differential pressure" value={pressure} onChangeText={setPressure} placeholder="e.g. 18 kPa" />
      <Text style={styles.label}>Inspection findings</Text><Text style={styles.findingHint}>Select all findings observed during inspection.</Text>
      <View style={styles.findingList}>{PREDEFINED_FINDINGS.map((item) => { const checked = selectedFindings.includes(item); return <Pressable key={item} onPress={() => setSelectedFindings(current => checked ? current.filter(value => value !== item) : [...current, item])} style={styles.findingOption}><View style={[styles.findingCheckbox, checked && styles.findingCheckboxSelected]}>{checked && <Text style={styles.findingCheckmark}>✓</Text>}</View><Text style={styles.findingText}>{item}</Text></Pressable>; })}</View>
      <View style={styles.otherFindingWrap}><Text style={styles.label}>Other findings (optional)</Text><TextInput value={otherFinding} onChangeText={setOtherFinding} placeholder="Enter any additional findings" multiline style={[styles.input, styles.multiline]} placeholderTextColor="#8793A3" /></View>
      <Text style={styles.findingHint}>{selectedFindings.length + (otherFinding.trim() ? 1 : 0)} finding(s) selected</Text><Field label="Service amount (INR)" value={serviceCost} onChangeText={setServiceCost} keyboardType="decimal-pad" placeholder="Enter agreed service amount" />
      <Text style={styles.section}>INSPECTION PHOTOS (OPTIONAL)</Text>
      <Text style={styles.findingHint}>Add up to 5 before-cleaning photos. Customers can review these on the approval page and in the signed PDF.</Text>
      <View style={styles.row}>
        <Pressable style={[styles.documentButton, { flex: 1 }]} onPress={() => chooseNewInspectionPhotos('camera')} disabled={newPhotoPicking || newInspectionPhotos.length >= 5}>
          {newPhotoPicking ? <ActivityIndicator color="#117D75" /> : <Text style={styles.documentButtonText}>Take photo</Text>}
        </Pressable>
        <Pressable style={[styles.documentButton, { flex: 1 }]} onPress={() => chooseNewInspectionPhotos('library')} disabled={newPhotoPicking || newInspectionPhotos.length >= 5}>
          <Text style={styles.documentButtonText}>Choose from gallery</Text>
        </Pressable>
      </View>
      {newInspectionPhotos.length > 0 ? <View style={styles.photoGrid}>{newInspectionPhotos.map(photo => <View key={photo.id} style={styles.photoTile}>
        <Image source={{ uri: photo.uri }} style={styles.photoThumb} resizeMode="cover" />
        <Text style={styles.photoTypeLabel}>BEFORE CLEANING</Text>
        <Pressable onPress={() => setNewInspectionPhotos(current => current.filter(item => item.id !== photo.id))} style={styles.removePhotoButton}><Text style={styles.removePhotoText}>Remove photo</Text></Pressable>
      </View>)}</View> : <Text style={styles.emptyPhotoText}>No photos selected yet.</Text>}
      <Text style={styles.findingHint}>{newInspectionPhotos.length}/5 photos selected · Photos are compressed before upload to reduce storage usage.</Text>
      <View style={styles.note}><Text style={styles.noteTitle}>Customer approval</Text><Text style={styles.noteText}>Save this inspection as a draft, or save it and open WhatsApp with a secure customer approval link. Selected photos upload before the link is generated.</Text></View>
      <Pressable style={[styles.button, saving && styles.disabled]} onPress={() => saveInspection(false)} disabled={saving}>{saving ? <ActivityIndicator color="#fff" /> : <Text style={styles.buttonText}>{editingInspectionId ? 'Update inspection draft' : 'Save inspection draft'}</Text>}</Pressable>
      <Pressable style={[styles.approvalButton, saving && styles.disabled]} onPress={() => saveInspection(true)} disabled={saving}>{saving ? <ActivityIndicator color="#fff" /> : <Text style={styles.buttonText}>{editingInspectionId ? 'Update & Send Approval via WhatsApp' : 'Save & Send Approval via WhatsApp'}</Text>}</Pressable>
      {!!editingInspectionId && <Pressable style={styles.secondaryButton} onPress={() => { setEditingInspectionId(null); setScreen('history'); }}><Text style={styles.secondaryText}>Cancel editing</Text></Pressable>}
    </ScrollView></KeyboardAvoidingView>}
    <Modal visible={completeJobModalVisible} transparent animationType="fade" presentationStyle="overFullScreen" onRequestClose={() => { Keyboard.dismiss(); setCompleteJobModalVisible(false); }}>
      <View style={styles.completionModalBackdrop}>
        <KeyboardAvoidingView style={styles.completionKeyboardAvoider} behavior={Platform.OS === 'ios' ? 'padding' : 'height'} keyboardVerticalOffset={Platform.OS === 'ios' ? 12 : 0}>
          <View style={styles.completionModalCard}>
            <View style={styles.completionModalHandle} />
            <ScrollView contentContainerStyle={styles.completionModalScrollContent} keyboardShouldPersistTaps="handled" keyboardDismissMode="on-drag" showsVerticalScrollIndicator={false}>
              <Text style={styles.completionModalTitle}>Complete Job</Text>
              <Text style={styles.completionModalHint}>Enter the final amount charged to the customer.</Text>
              <Text style={styles.label}>Actual service amount (₹)</Text>
              <Text style={styles.completionModalHint}>The amount entered during inspection is prefilled. Verify or adjust the final amount before completing the job.</Text>
              <TextInput value={completionAmount} onChangeText={value => setCompletionAmount(value.replace(/[^0-9.]/g, ''))} placeholder="e.g. 2500" keyboardType="decimal-pad" style={styles.completionAmountInput} placeholderTextColor="#8793A3" />
              <Text style={[styles.label, { marginTop: 16 }]}>Payment received?</Text>
              <View style={styles.completionPaymentRow}>
                <Pressable onPress={() => { Keyboard.dismiss(); setCompletionPaymentReceived(true); }} style={[styles.completionPaymentOption, completionPaymentReceived && styles.completionPaymentOptionActive]}><Text style={[styles.completionPaymentText, completionPaymentReceived && styles.completionPaymentTextActive]}>✓ Yes, received</Text></Pressable>
                <Pressable onPress={() => { Keyboard.dismiss(); setCompletionPaymentReceived(false); }} style={[styles.completionPaymentOption, !completionPaymentReceived && styles.completionPaymentOptionActive]}><Text style={[styles.completionPaymentText, !completionPaymentReceived && styles.completionPaymentTextActive]}>Not received</Text></Pressable>
              </View>
              <Text style={styles.completionModalHint}>{completionPaymentReceived ? 'This amount will be included in revenue generated.' : 'This amount will be shown as pending collection, not revenue.'}</Text>
              <Pressable style={[styles.button, statusUpdating && styles.disabled]} onPress={() => { Keyboard.dismiss(); confirmCompleteJob(); }} disabled={statusUpdating}>{statusUpdating ? <ActivityIndicator color="#fff" /> : <Text style={styles.buttonText}>Confirm & Complete Job</Text>}</Pressable>
              <Pressable style={styles.secondaryButton} onPress={() => { Keyboard.dismiss(); setCompleteJobModalVisible(false); }} disabled={statusUpdating}><Text style={styles.secondaryText}>Cancel</Text></Pressable>
            </ScrollView>
          </View>
        </KeyboardAvoidingView>
      </View>
    </Modal>
    <Modal visible={paymentModalVisible} transparent animationType="fade" presentationStyle="overFullScreen" onRequestClose={() => { Keyboard.dismiss(); setPaymentModalVisible(false); }}>
      <View style={styles.completionModalBackdrop}>
        <KeyboardAvoidingView style={styles.completionKeyboardAvoider} behavior={Platform.OS === 'ios' ? 'padding' : 'height'} keyboardVerticalOffset={Platform.OS === 'ios' ? 12 : 0}>
          <View style={styles.completionModalCard}>
            <View style={styles.completionModalHandle} />
            <ScrollView ref={paymentScrollRef} contentContainerStyle={styles.completionModalScrollContent} keyboardShouldPersistTaps="handled" keyboardDismissMode="on-drag" automaticallyAdjustKeyboardInsets={Platform.OS === 'ios'} showsVerticalScrollIndicator={false}>
              <Text style={styles.completionModalTitle}>{inspectionDetail?.payment_received ? 'Edit Payment' : 'Record Payment'}</Text>
              <Text style={styles.completionModalHint}>{inspectionDetail?.payment_received ? 'Update the amount recorded as received. The latest update time and staff member will be saved.' : (inspectionDetail?.actual_service_amount == null && inspectionDetail?.service_cost == null ? 'No service amount was entered for this job. Enter the amount actually received from the customer.' : 'Confirm the amount actually received from the customer. Adjust it if it differs from the service amount.')}</Text>
              <Text style={styles.label}>Amount received (₹)</Text>
              <TextInput value={paymentAmount} onChangeText={value => setPaymentAmount(value.replace(/[^0-9.]/g, ''))} placeholder="Enter amount received" keyboardType="decimal-pad" returnKeyType="done" blurOnSubmit onFocus={() => requestAnimationFrame(() => paymentScrollRef.current?.scrollToEnd({ animated: true }))} style={styles.completionAmountInput} placeholderTextColor="#8793A3" />
              <Pressable style={[styles.button, statusUpdating && styles.disabled]} onPress={() => { Keyboard.dismiss(); markPaymentReceived(); }} disabled={statusUpdating}>{statusUpdating ? <ActivityIndicator color="#fff" /> : <Text style={styles.buttonText}>{inspectionDetail?.payment_received ? 'Save Payment Changes' : 'Confirm Payment Received'}</Text>}</Pressable>
              <Pressable style={styles.secondaryButton} onPress={() => { Keyboard.dismiss(); setPaymentModalVisible(false); }} disabled={statusUpdating}><Text style={styles.secondaryText}>Cancel</Text></Pressable>
            </ScrollView>
          </View>
        </KeyboardAvoidingView>
      </View>
    </Modal>
  </SafeAreaView>;
}
function Tab({ label, active, onPress }: { label: string; active: boolean; onPress: () => void }) { return <Pressable onPress={onPress} style={[styles.tab, active && styles.activeTab]}><Text style={[styles.tabText, active && styles.activeTabText]}>{label}</Text></Pressable>; }
function Stat({ label, value, onPress }: { label: string; value: number; onPress: () => void }) { return <Pressable accessibilityRole="button" hitSlop={4} android_ripple={{ color: '#DDF4EF' }} onPress={onPress} style={({ pressed }) => [styles.stat, pressed && styles.statPressed]}><Text style={styles.statValue}>{value}</Text><Text style={styles.statLabel}>{label}</Text><Text style={styles.statAction}>View jobs →</Text></Pressable>; }

function InspectionTimeline({ status }: { status: string }) {
  const steps = [
    { value: 'draft', label: 'Draft' },
    { value: 'inspection_completed', label: 'Inspection completed' },
    { value: 'approval_pending', label: 'Approval pending' },
    { value: 'approved', label: 'Customer approved' },
    { value: 'cleaning_in_progress', label: 'Cleaning in progress' },
    { value: 'completed', label: 'Completed' },
  ];
  const terminal = status === 'rejected' || status === 'expired' || status === 'revoked';
  const activeIndex = steps.findIndex(step => step.value === status);
  const visibleIndex = terminal ? steps.findIndex(step => step.value === 'approval_pending') : Math.max(activeIndex, 0);
  const terminalLabel = status === 'rejected' ? 'Customer rejected approval' : status === 'expired' ? 'Approval link expired' : 'Approval revoked';

  return (
    <View style={styles.timelineWrap}>
      <Text style={styles.timelineHeading}>INSPECTION PROGRESS</Text>
      {steps.map((step, index) => {
        const done = !terminal && activeIndex >= index;
        const current = !terminal && activeIndex === index;
        const reached = terminal && index <= visibleIndex;
        return (
          <View key={step.value} style={styles.timelineStep}>
            <View style={styles.timelineRail}>
              <View style={[styles.timelineDot, (done || reached) && styles.timelineDotDone, current && styles.timelineDotCurrent]}>
                {(done || reached) && <Text style={styles.timelineTick}>✓</Text>}
              </View>
              {index < steps.length - 1 && <View style={[styles.timelineLine, done && index < activeIndex && styles.timelineLineDone]} />}
            </View>
            <Text style={[styles.timelineLabel, current && styles.timelineLabelCurrent, done && !current && styles.timelineLabelDone]}>{step.label}</Text>
            {current && <Text style={styles.timelineCurrentTag}>CURRENT</Text>}
          </View>
        );
      })}
      {terminal && <View style={styles.timelineTerminal}><Text style={styles.timelineTerminalText}>{terminalLabel}</Text></View>}
      {activeIndex < 0 && !terminal && <Text style={styles.timelineUnknown}>Current status: {status.replaceAll('_', ' ')}</Text>}
      <Text style={styles.timelineNote}>Progress is based on the inspection's current status. Historical stage timestamps are not recorded here.</Text>
    </View>
  );
}

function InspectionCard({
  row,
  onSendApproval,
  sending,
  onViewDocument,
  onDownloadDocument,
  onShareDocument,
  onEditDraft,
  onViewDetails,
  openingDocument,
}: {
  row: InspectionRow;
  onSendApproval: () => void;
  sending: boolean;
  onViewDocument: () => void;
  onDownloadDocument: () => void;
  onShareDocument: () => void;
  onEditDraft: () => void;
  onViewDetails: () => void;
  openingDocument: boolean;
}) {
  const [expanded, setExpanded] = useState(false);
  const vehicle = row.vehicles;
  const customer = row.customers;
  const canSend = !['approved', 'completed', 'cleaning_in_progress'].includes(row.status);
  const hasApprovalDocument = ['approved', 'cleaning_in_progress', 'completed'].includes(row.status);

  return (
    <View style={styles.card}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`${vehicle?.registration_number || 'Vehicle'} job details`}
        accessibilityHint={expanded ? 'Collapse job progress and actions' : 'Expand job progress and actions'}
        onPress={() => setExpanded(current => !current)}
        style={({ pressed }) => [styles.cardSummaryPressable, pressed && styles.statPressed]}
      >
        <View style={styles.cardTop}>
          <Text style={styles.cardReg}>{vehicle?.registration_number || 'Vehicle'}</Text>
          <View style={styles.cardSummaryRight}><Text style={styles.status}>{row.status.replaceAll('_', ' ').toUpperCase()}</Text><Text style={styles.cardChevron}>{expanded ? '▲' : '▼'}</Text></View>
        </View>
        <Text style={styles.cardName}>{customer?.full_name || 'Customer'}</Text>
        <Text style={styles.cardMeta}>
          {[vehicle?.make, vehicle?.model].filter(Boolean).join(' ') || 'Vehicle details unavailable'} · {customer?.phone || 'No phone'}
        </Text>
        <View style={styles.cardBottom}>
          <Text style={styles.cardMeta}>{new Date(row.created_at).toLocaleDateString('en-IN')}</Text>
          <Text style={styles.cardCost}>{row.status === 'completed' && row.actual_service_amount != null ? money(row.actual_service_amount) : money(row.service_cost)}</Text>
        </View>
        <Text style={styles.cardExpandHint}>{expanded ? 'Tap to hide progress and actions' : 'Tap to view progress and actions'}</Text>
      </Pressable>
      {expanded && <View style={styles.cardExpandedContent}>
      <InspectionTimeline status={row.status} />
      {row.status === 'completed' && row.actual_service_amount != null && <Text style={styles.detailText}>Payment: {row.payment_received ? 'Received' : 'Pending'}</Text>}
      <Pressable style={styles.documentButton} onPress={onViewDetails}><Text style={styles.documentButtonText}>View inspection details</Text></Pressable>
      {row.status === 'draft' && <Pressable style={styles.documentButton} onPress={onEditDraft}><Text style={styles.documentButtonText}>Edit draft inspection</Text></Pressable>}
      {canSend && (
        <Pressable
          style={[styles.approvalButton, sending && styles.disabled]}
          onPress={onSendApproval}
          disabled={sending}
        >
          {sending ? <ActivityIndicator color="#fff" /> : <Text style={styles.buttonText}>Send customer approval via WhatsApp</Text>}
        </Pressable>
      )}
      {hasApprovalDocument && (
        <>
        <Pressable
          style={[styles.documentButton, openingDocument && styles.disabled]}
          onPress={onViewDocument}
          disabled={openingDocument}
        >
          {openingDocument ? (
            <ActivityIndicator color="#117D75" />
          ) : (
            <Text style={styles.documentButtonText}>View signed customer document</Text>
          )}
        </Pressable>
        <Pressable
          style={[styles.documentButton, openingDocument && styles.disabled]}
          onPress={onDownloadDocument}
          disabled={openingDocument}
        >
          <Text style={styles.documentButtonText}>Download PDF</Text>
        </Pressable>
        <Pressable
          style={[styles.documentButton, openingDocument && styles.disabled]}
          onPress={onShareDocument}
          disabled={openingDocument}
        >
          <Text style={styles.documentButtonText}>Share PDF</Text>
        </Pressable>
        </>
      )}
      </View>}
    </View>
  );
}

const styles = StyleSheet.create({ safe: { flex: 1, backgroundColor: '#F4F7FA' }, header: { backgroundColor: '#10243A', paddingHorizontal: 20, paddingTop: Platform.OS === 'android' ? (RNStatusBar.currentHeight || 24) + 10 : 15, paddingBottom: 15, flexDirection: 'row', alignItems: 'center', gap: 12 }, headerLogo: { width: 58, height: 58, borderRadius: 14 }, headerBrandCopy: { flex: 1 }, splashScreen: { flex: 1, backgroundColor: '#020A1B', alignItems: 'center', justifyContent: 'center' }, splashContent: { width: '100%', alignItems: 'center', justifyContent: 'center', paddingHorizontal: 24 }, splashLogo: { width: 300, height: 300, maxWidth: '82%', marginBottom: 22 }, splashSpinner: { marginTop: 2, marginBottom: 18 }, splashTitle: { color: '#FFFFFF', fontSize: 20, fontWeight: '900', letterSpacing: 3 }, splashSubtitle: { color: '#A9C7E8', fontSize: 11, fontWeight: '700', letterSpacing: 1, textAlign: 'center', marginTop: 8 }, splashLoadingText: { color: '#D7E6F8', fontSize: 13, marginTop: 28 }, logo: { width: 42, height: 42, borderRadius: 12, backgroundColor: '#16B8A6', alignItems: 'center', justifyContent: 'center' }, logoText: { color: '#10243A', fontWeight: '900', fontSize: 15 }, brand: { color: '#fff', fontWeight: '900', letterSpacing: 2, fontSize: 16 }, tagline: { color: '#B8C6D5', fontSize: 11, marginTop: 3 }, topBar: { paddingHorizontal: 20, paddingVertical: 10, flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }, topWelcome: { color: '#34465A', fontWeight: '700' }, signOutText: { color: '#168F87', fontWeight: '800', fontSize: 12 }, tabs: { flexDirection: 'row', paddingHorizontal: 12, borderBottomWidth: 1, borderColor: '#E0E7EE', backgroundColor: '#fff' }, tab: { flex: 1, paddingVertical: 13, alignItems: 'center', borderBottomWidth: 2, borderBottomColor: 'transparent' }, activeTab: { borderBottomColor: '#16B8A6' }, tabText: { fontSize: 11, color: '#718096', fontWeight: '700' }, activeTabText: { color: '#10243A' }, content: { padding: 18, paddingBottom: 72 }, loginContent: { paddingHorizontal: 20, paddingTop: 32, paddingBottom: 28, flexGrow: 0 }, loginFieldWrap: { flexGrow: 0, flexShrink: 0 }, loginButton: { marginTop: 6 }, pageTitle: { fontSize: 25, fontWeight: '800', color: '#10243A', marginTop: 4 }, subtitle: { color: '#687789', marginTop: 5, marginBottom: 18, fontSize: 13, lineHeight: 19 }, titleRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }, refresh: { paddingHorizontal: 13, paddingVertical: 9, backgroundColor: '#E5F4F2', borderRadius: 9 }, refreshText: { color: '#117D75', fontWeight: '800', fontSize: 12 }, expandedJobsPanel: { backgroundColor: '#F8FBFC', borderWidth: 1, borderColor: '#DCE8EC', borderRadius: 14, padding: 12, marginTop: 10, marginBottom: 8 }, expandedJobsHeader: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 10 }, expandedJobsTitle: { color: '#10243A', fontSize: 14, fontWeight: '900' }, expandedJobsCount: { color: '#687789', fontSize: 10, marginTop: 3 }, collapseJobs: { paddingHorizontal: 10, paddingVertical: 7, borderRadius: 8, backgroundColor: '#E7EDF3' }, collapseJobsText: { color: '#34465A', fontSize: 10, fontWeight: '800' }, statsGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: 10, marginBottom: 8 }, analyticsCard: { backgroundColor: '#fff', borderRadius: 13, padding: 15, borderWidth: 1, borderColor: '#E4EAF0', marginTop: 10 }, analyticsTitle: { color: '#687789', fontSize: 10, fontWeight: '900', letterSpacing: 1 }, analyticsAmount: { color: '#10243A', fontSize: 25, fontWeight: '900', marginTop: 7 }, analyticsHint: { color: '#8793A3', fontSize: 10, lineHeight: 15, marginTop: 4 }, quotePeriodChips: { flexDirection: 'row', flexWrap: 'wrap', gap: 7, marginTop: 12 }, monthRow: { flexDirection: 'row', alignItems: 'center', gap: 9, marginTop: 11 }, monthLabel: { width: 34, color: '#526273', fontSize: 11, fontWeight: '700' }, monthTrack: { flex: 1, height: 9, borderRadius: 6, backgroundColor: '#EEF2F5', overflow: 'hidden' }, monthBar: { height: 9, borderRadius: 6, backgroundColor: '#16B8A6' }, monthCount: { width: 22, textAlign: 'right', color: '#34465A', fontSize: 11, fontWeight: '800' }, statusBreakdown: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginTop: 10 }, statusBreakdownText: { color: '#526273', backgroundColor: '#F1F5F7', borderRadius: 7, paddingHorizontal: 9, paddingVertical: 6, fontSize: 10, fontWeight: '700' }, analyticsFootnote: { color: '#8793A3', fontSize: 10, lineHeight: 15, marginTop: 9 }, dashboardHint: { color: '#687789', fontSize: 11, marginBottom: 8 }, stat: { flexGrow: 1, flexBasis: '47%', minWidth: 132, backgroundColor: '#fff', borderRadius: 13, padding: 15, borderWidth: 1, borderColor: '#E4EAF0' }, statPressed: { opacity: 0.72, borderColor: '#16B8A6' }, statAction: { color: '#168F87', fontSize: 10, fontWeight: '800', marginTop: 8 }, statValue: { fontSize: 26, fontWeight: '900', color: '#10243A' }, statLabel: { fontSize: 11, color: '#687789', marginTop: 4 }, section: { color: '#168F87', fontWeight: '800', fontSize: 11, letterSpacing: 1.2, marginTop: 18, marginBottom: 8 }, field: { flex: 1, marginBottom: 12 }, label: { color: '#34465A', fontWeight: '600', fontSize: 12, marginBottom: 6 }, input: { backgroundColor: '#fff', borderColor: '#DCE4EC', borderWidth: 1, borderRadius: 10, paddingHorizontal: 12, paddingVertical: Platform.OS === 'ios' ? 13 : 10, minHeight: 48, color: '#10243A', fontSize: 16 }, multiline: { minHeight: 86, textAlignVertical: 'top' }, row: { flexDirection: 'row', flexWrap: 'wrap', gap: 10 }, button: { backgroundColor: '#10243A', padding: 16, borderRadius: 12, alignItems: 'center', justifyContent: 'center', minHeight: 52, marginTop: 14 }, buttonText: { color: '#fff', fontWeight: '800', fontSize: 14 }, disabled: { opacity: .65 }, note: { backgroundColor: '#E8F6F4', padding: 14, borderRadius: 12, marginTop: 8 }, noteTitle: { color: '#116B66', fontWeight: '800', marginBottom: 4 }, noteText: { color: '#35635F', lineHeight: 19, fontSize: 12 }, detailCard: { backgroundColor: "#FFFFFF", borderRadius: 14, padding: 16, borderWidth: 1, borderColor: "#E4EAF0", marginBottom: 18 }, detailPrimary: { color: "#10243A", fontSize: 15, fontWeight: "800", marginTop: 4 }, detailText: { color: "#526273", fontSize: 12, lineHeight: 19, marginTop: 4 }, signatureImage: { width: "100%", height: 110, backgroundColor: "#FFFFFF", borderWidth: 1, borderColor: "#E4EAF0", borderRadius: 8, marginTop: 8 }, card: { backgroundColor: '#fff', padding: 14, borderRadius: 12, borderWidth: 1, borderColor: '#E4EAF0', marginBottom: 10 }, cardSummaryPressable: { borderRadius: 8 }, cardSummaryRight: { flexDirection: 'row', alignItems: 'center', gap: 8 }, cardChevron: { color: '#168F87', fontSize: 11, fontWeight: '900' }, cardExpandHint: { color: '#168F87', fontSize: 10, fontWeight: '800', marginTop: 8 }, cardExpandedContent: { marginTop: 4, borderTopWidth: 1, borderTopColor: '#EEF1F4', paddingTop: 8 }, cardTop: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }, cardReg: { fontSize: 15, fontWeight: '900', color: '#10243A' }, status: { fontSize: 9, fontWeight: '900', color: '#117D75', backgroundColor: '#E5F4F2', paddingHorizontal: 8, paddingVertical: 5, borderRadius: 7 }, cardName: { fontSize: 13, fontWeight: '700', color: '#34465A', marginTop: 8 }, cardMeta: { fontSize: 11, color: '#7A8795', marginTop: 4 }, cardBottom: { flexDirection: 'row', justifyContent: 'space-between', marginTop: 10, paddingTop: 9, borderTopWidth: 1, borderTopColor: '#EEF1F4' }, timelineWrap: { marginTop: 12, padding: 11, backgroundColor: '#F7F9FB', borderRadius: 10 }, timelineHeading: { color: '#687789', fontSize: 9, fontWeight: '900', letterSpacing: 1, marginBottom: 10 }, timelineStep: { minHeight: 27, flexDirection: 'row', alignItems: 'flex-start' }, timelineRail: { width: 20, alignItems: 'center', alignSelf: 'stretch' }, timelineDot: { width: 15, height: 15, borderRadius: 8, borderWidth: 1.5, borderColor: '#B9C4CF', backgroundColor: '#fff', alignItems: 'center', justifyContent: 'center', zIndex: 1 }, timelineDotDone: { backgroundColor: '#DDF4EF', borderColor: '#168F87' }, timelineDotCurrent: { borderWidth: 2.5 }, timelineTick: { color: '#117D75', fontSize: 9, fontWeight: '900', lineHeight: 12 }, timelineLine: { position: 'absolute', top: 14, bottom: -1, width: 2, backgroundColor: '#DCE4EC' }, timelineLineDone: { backgroundColor: '#168F87' }, timelineLabel: { color: '#8793A3', fontSize: 11, paddingLeft: 7, paddingTop: 1, flex: 1 }, timelineLabelDone: { color: '#526273' }, timelineLabelCurrent: { color: '#10243A', fontWeight: '900' }, timelineCurrentTag: { color: '#117D75', fontSize: 8, fontWeight: '900', paddingTop: 2 }, timelineTerminal: { marginTop: 7, marginLeft: 20, backgroundColor: '#FFF1F0', borderRadius: 7, padding: 8 }, timelineTerminalText: { color: '#B42318', fontSize: 11, fontWeight: '800' }, timelineUnknown: { color: '#805B12', fontSize: 11, marginTop: 5 }, timelineNote: { color: '#8793A3', fontSize: 9, lineHeight: 13, marginTop: 7 }, cardCost: { fontSize: 12, fontWeight: '800', color: '#10243A' }, empty: { textAlign: 'center', color: '#7A8795', paddingVertical: 25, fontSize: 13 }, center: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: 12 }, loadingText: { color: '#687789', fontSize: 13 }, secondaryButton: { backgroundColor: '#E7EDF3', borderRadius: 10, padding: 14, alignItems: 'center', marginTop: 8 }, secondaryText: { color: '#10243A', fontWeight: '800' }, helper: { color: '#687789', fontSize: 12, marginTop: 16 }, fieldError: { color: '#B45309' }, lookupButton: { backgroundColor: '#E5F4F2', padding: 12, borderRadius: 10, alignItems: 'center', marginTop: -4, marginBottom: 10 }, lookupButtonText: { color: '#117D75', fontWeight: '800', fontSize: 12 }, lookupMessage: { color: '#35635F', fontSize: 12, marginBottom: 10, lineHeight: 18 }, associationNotice: { backgroundColor: '#FFF7E6', borderColor: '#F2D28B', borderWidth: 1, borderRadius: 12, padding: 13, marginBottom: 12 }, associationNoticeTitle: { color: '#805B12', fontWeight: '800', fontSize: 12, marginBottom: 5 }, associationNoticeText: { color: '#6F5A2A', fontSize: 12, lineHeight: 18, marginBottom: 10 }, associationButton: { backgroundColor: '#10243A', padding: 13, borderRadius: 10, alignItems: 'center', justifyContent: 'center', minHeight: 46 }, findingHint: { color: '#687789', fontSize: 11, marginTop: -3, marginBottom: 9 }, findingList: { backgroundColor: '#fff', borderWidth: 1, borderColor: '#DCE4EC', borderRadius: 12, paddingHorizontal: 12, marginBottom: 12 }, findingOption: { flexDirection: 'row', alignItems: 'center', paddingVertical: 12, borderBottomWidth: 1, borderBottomColor: '#EEF1F4', gap: 10 }, findingCheckbox: { width: 21, height: 21, borderWidth: 1.5, borderColor: '#AAB6C3', borderRadius: 5, alignItems: 'center', justifyContent: 'center' }, findingCheckboxSelected: { backgroundColor: '#168F87', borderColor: '#168F87' }, findingCheckmark: { color: '#fff', fontWeight: '900', fontSize: 14, lineHeight: 17 }, findingText: { flex: 1, color: '#34465A', fontSize: 13, lineHeight: 19 }, otherFindingWrap: { marginBottom: 8 }, jobActionCard: { backgroundColor: '#F0FAF8', borderWidth: 1, borderColor: '#BFE8DF', borderRadius: 12, padding: 13, marginTop: 10 }, jobActionTitle: { color: '#10243A', fontSize: 13, fontWeight: '900' }, jobActionPrimary: { backgroundColor: '#168F87', padding: 14, borderRadius: 10, alignItems: 'center', justifyContent: 'center', minHeight: 48, marginTop: 12 }, approvalButton: { backgroundColor: '#168F87', padding: 13, borderRadius: 10, alignItems: 'center', justifyContent: 'center', minHeight: 46, marginTop: 12 }, documentButton: { backgroundColor: '#E5F4F2', padding: 13, borderRadius: 10, alignItems: 'center', justifyContent: 'center', minHeight: 46, marginTop: 8 }, documentButtonText: { color: '#117D75', fontWeight: '800', fontSize: 13 }, photoCategoryRow: { flexDirection: 'row', gap: 8, marginTop: 10 }, photoCategory: { flex: 1, padding: 10, borderRadius: 9, backgroundColor: '#F0F3F6', alignItems: 'center' }, photoCategoryActive: { backgroundColor: '#DDF4EF', borderWidth: 1, borderColor: '#168F87' }, photoCategoryText: { color: '#59697A', fontSize: 11, fontWeight: '700' }, photoCategoryTextActive: { color: '#117D75' }, photoGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: 10, marginTop: 12 }, photoTile: { flexGrow: 1, flexBasis: '46%', minWidth: 125, backgroundColor: '#F7F9FB', borderRadius: 9, padding: 7, borderWidth: 1, borderColor: '#E4EAF0' }, photoThumb: { width: '100%', height: 130, borderRadius: 6, backgroundColor: '#E8EDF2' }, photoTypeLabel: { color: '#117D75', fontSize: 9, fontWeight: '900', marginTop: 6 }, removePhotoButton: { marginTop: 7, paddingVertical: 7, borderRadius: 7, backgroundColor: '#FFF1F0', alignItems: 'center' }, removePhotoText: { color: '#B42318', fontSize: 10, fontWeight: '800' }, photoDate: { color: '#8793A3', fontSize: 9, marginTop: 2 }, emptyPhotoText: { color: '#8793A3', fontSize: 11, marginTop: 10 }, photoViewer: { flex: 1, backgroundColor: 'rgba(0,0,0,0.96)', justifyContent: 'center', alignItems: 'center' }, photoViewerClose: { position: 'absolute', top: 48, right: 20, zIndex: 2, padding: 12 }, photoViewerCloseText: { color: '#fff', fontWeight: '800' }, photoViewerImage: { width: '100%', height: '85%' }, completionModalBackdrop: { flex: 1, backgroundColor: 'rgba(10,24,38,0.55)', justifyContent: 'flex-end' }, completionKeyboardAvoider: { width: '100%', justifyContent: 'flex-end' }, completionModalCard: { backgroundColor: '#FFFFFF', borderTopLeftRadius: 22, borderTopRightRadius: 22, paddingHorizontal: 20, paddingTop: 16, paddingBottom: Platform.OS === 'ios' ? 24 : 12, maxHeight: '88%', width: '100%' }, completionModalScrollContent: { paddingBottom: 12 }, completionModalHandle: { width: 42, height: 5, borderRadius: 4, backgroundColor: '#D6DEE6', alignSelf: 'center', marginBottom: 18 }, completionModalTitle: { color: '#10243A', fontSize: 20, fontWeight: '900' }, completionModalHint: { color: '#687789', fontSize: 12, lineHeight: 18, marginTop: 5, marginBottom: 14 }, completionAmountInput: { backgroundColor: '#F8FAFC', borderColor: '#DCE4EC', borderWidth: 1, borderRadius: 12, paddingHorizontal: 14, paddingVertical: 14, minHeight: 54, color: '#10243A', fontSize: 22, fontWeight: '800' }, completionPaymentRow: { flexDirection: 'row', gap: 9 }, completionPaymentOption: { flex: 1, borderWidth: 1, borderColor: '#DCE4EC', borderRadius: 10, paddingVertical: 13, alignItems: 'center', backgroundColor: '#F8FAFC' }, completionPaymentOptionActive: { borderColor: '#168F87', backgroundColor: '#E5F4F2' }, completionPaymentText: { color: '#526273', fontWeight: '700', fontSize: 12 }, completionPaymentTextActive: { color: '#117D75', fontWeight: '900' }, filterPanel: { backgroundColor: '#FFFFFF', borderWidth: 1, borderColor: '#E4EAF0', borderRadius: 12, padding: 13, marginBottom: 14 }, filterChips: { flexDirection: 'row', flexWrap: 'wrap', gap: 7 }, filterChip: { paddingHorizontal: 10, paddingVertical: 8, borderRadius: 18, backgroundColor: '#F0F3F6', borderWidth: 1, borderColor: '#E1E7ED' }, filterChipActive: { backgroundColor: '#E5F4F2', borderColor: '#168F87' }, filterChipText: { color: '#59697A', fontSize: 11, fontWeight: '700' }, filterChipTextActive: { color: '#117D75' }, clearFilters: { alignSelf: 'flex-end', paddingVertical: 9, paddingHorizontal: 4 }, clearFiltersText: { color: '#117D75', fontWeight: '800', fontSize: 12 }, rolePicker: { flexDirection: 'row', gap: 8, marginBottom: 6 }, roleOption: { flex: 1, borderWidth: 1, borderColor: '#DCE4EC', borderRadius: 9, padding: 13, alignItems: 'center', backgroundColor: '#F7F9FB' }, roleOptionActive: { borderColor: '#168F87', backgroundColor: '#E5F4F2' }, roleOptionText: { color: '#526273', fontWeight: '700', fontSize: 13 }, roleOptionTextActive: { color: '#117D75' }, userCard: { backgroundColor: '#fff', borderWidth: 1, borderColor: '#E4EAF0', borderRadius: 12, padding: 13, marginBottom: 9, flexDirection: 'row', alignItems: 'center', gap: 10 }, userName: { color: '#10243A', fontSize: 14, fontWeight: '800' }, userEmail: { color: '#687789', fontSize: 11, marginTop: 4 }, userMetaRow: { flexDirection: 'row', alignItems: 'center', gap: 8, marginTop: 8 }, userRole: { color: '#526273', fontSize: 9, fontWeight: '900', letterSpacing: .8 }, userStatus: { fontSize: 9, fontWeight: '900', paddingHorizontal: 7, paddingVertical: 4, borderRadius: 6, overflow: 'hidden' }, userStatusActive: { color: '#117D75', backgroundColor: '#E5F4F2' }, userStatusInactive: { color: '#A33A32', backgroundColor: '#FFF1F0' }, userAction: { backgroundColor: '#FFF1F0', paddingHorizontal: 10, paddingVertical: 9, borderRadius: 8 }, userActionActivate: { backgroundColor: '#E5F4F2' }, userActionText: { color: '#34465A', fontSize: 10, fontWeight: '800' }, currentUserLabel: { color: '#117D75', fontSize: 9, fontWeight: '900' }, secondaryButton: { marginTop: 8, padding: 12, alignItems: 'center', borderRadius: 9, borderWidth: 1, borderColor: '#DCE4EC' }, secondaryButtonText: { color: '#526273', fontWeight: '800', fontSize: 12 } });
