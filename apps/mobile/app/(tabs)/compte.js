import NaviMascot from '@/components/NaviMascot';
import { supabase } from '@/lib/supabase';
import { Ionicons } from '@expo/vector-icons';
import { useEffect, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  Platform,
  ScrollView,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from 'react-native';

export default function CompteScreen() {
  const [user, setUser] = useState(null);
  const [loading, setLoading] = useState(true);

  // Fetch current user from Supabase
  useEffect(() => {
    async function loadUserData() {
      try {
        const { data: { user } } = await supabase.auth.getUser();
        setUser(user);
      } catch (error) {
        console.error('Error loading user profile:', error);
      } finally {
        setLoading(false);
      }
    }

    loadUserData();
  }, []);

  // Handle Logout
  const handleSignOut = async () => {
    try {
      const { error } = await supabase.auth.signOut();
      if (error) throw error;
    } catch (error) {
      Alert.alert('Erreur', 'Impossible de se déconnecter pour le moment.');
    }
  };

  const sections = [
    {
      title: 'Préférences',
      items: [
        { icon: 'text-outline', label: 'Taille du texte', value: 'Normal' },
        { icon: 'contrast-outline', label: 'Contraste', value: 'Standard' },
        { icon: 'moon-outline', label: 'Mode sombre', value: 'Auto' },
        { icon: 'language-outline', label: 'Langue', value: 'Français' },
      ],
    },
    {
      title: 'Application',
      items: [
        { icon: 'notifications-outline', label: 'Notifications' },
        { icon: 'shield-checkmark-outline', label: 'Confidentialité' },
        { icon: 'help-circle-outline', label: 'Aide & FAQ' },
        { icon: 'star-outline', label: 'Noter l\'app' },
      ],
    },
  ];

  // Derive dynamic user details
  const userName = user?.user_metadata?.full_name || user?.email?.split('@')[0] || 'Utilisateur';
  const userEmail = user?.email || 'Non renseigné';

  return (
    <ScrollView style={s.container} contentContainerStyle={s.content}>
      {/* Profil */}
      <View style={s.profileCard}>
        <NaviMascot size={70} mood="happy" bounce={false} style={{}} />
        {loading ? (
          <View style={[s.profileInfo, { justifyContent: 'center' }]}>
            <ActivityIndicator color="#1877F2" />
          </View>
        ) : (
          <View style={s.profileInfo}>
            <Text style={s.profileName}>{userName}</Text>
            <Text style={s.profileEmail}>{userEmail}</Text>
          </View>
        )}
        <TouchableOpacity style={s.editBtn}>
          <Ionicons name="pencil-outline" size={16} color="#1877F2" />
        </TouchableOpacity>
      </View>

      {/* Sections */}
      {sections.map((section, si) => (
        <View key={si} style={s.section}>
          <Text style={s.sectionTitle}>{section.title}</Text>
          <View style={s.card}>
            {section.items.map((item, i) => (
              <TouchableOpacity key={i} style={[s.row, i < section.items.length - 1 && s.rowBorder]}>
                <Ionicons name={item.icon} size={20} color="#1877F2" />
                <Text style={s.rowLabel}>{item.label}</Text>
                <View style={s.rowRight}>
                  {item.value && <Text style={s.rowValue}>{item.value}</Text>}
                  <Ionicons name="chevron-forward" size={16} color="#D4D4D8" />
                </View>
              </TouchableOpacity>
            ))}
          </View>
        </View>
      ))}

      {/* Déconnexion */}
      <TouchableOpacity
        style={s.logoutBtn}
        onPress={() => Alert.alert('Déconnexion', 'Tu veux te déconnecter ?', [
          { text: 'Annuler', style: 'cancel' },
          { text: 'Déconnexion', style: 'destructive', onPress: handleSignOut },
        ])}
      >
        <Ionicons name="log-out-outline" size={20} color="#EF4444" />
        <Text style={s.logoutText}>Se déconnecter</Text>
      </TouchableOpacity>

      <Text style={s.version}>Navi Assistant v1.0.0</Text>
    </ScrollView>
  );
}

const s = StyleSheet.create({
  container: { flex: 1, backgroundColor: '#FAFAFF' },
  content: { paddingHorizontal: 20, paddingTop: Platform.OS === 'ios' ? 70 : 50, paddingBottom: 40 },
  profileCard: {
    flexDirection: 'row', alignItems: 'center', backgroundColor: '#fff',
    padding: 16, borderRadius: 20, marginBottom: 24,
    borderWidth: 1, borderColor: '#F4F4F5',
  },
  profileInfo: { flex: 1, marginLeft: 14 },
  profileName: { fontSize: 18, fontWeight: '600', color: '#1E1B4B' },
  profileEmail: { fontSize: 13, color: '#A1A1AA', marginTop: 2 },
  editBtn: {
    width: 36, height: 36, borderRadius: 18,
    backgroundColor: '#EDE9FE', justifyContent: 'center', alignItems: 'center',
  },
  section: { marginBottom: 20 },
  sectionTitle: { fontSize: 13, fontWeight: '600', color: '#A1A1AA', marginBottom: 8, marginLeft: 4, textTransform: 'uppercase', letterSpacing: 0.5 },
  card: { backgroundColor: '#fff', borderRadius: 16, borderWidth: 1, borderColor: '#F4F4F5', overflow: 'hidden' },
  row: { flexDirection: 'row', alignItems: 'center', paddingVertical: 14, paddingHorizontal: 16, gap: 12 },
  rowBorder: { borderBottomWidth: 1, borderBottomColor: '#F4F4F5' },
  rowLabel: { flex: 1, fontSize: 15, color: '#3F3F46' },
  rowRight: { flexDirection: 'row', alignItems: 'center', gap: 4 },
  rowValue: { fontSize: 14, color: '#A1A1AA' },
  logoutBtn: {
    flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8,
    backgroundColor: '#FEF2F2', paddingVertical: 14, borderRadius: 14, marginTop: 8,
    borderWidth: 1, borderColor: '#FECACA',
  },
  logoutText: { fontSize: 15, color: '#EF4444', fontWeight: '500' },
  version: { fontSize: 12, color: '#D4D4D8', textAlign: 'center', marginTop: 20 },
});