import React, { createContext, useContext, useState, useEffect, ReactNode, useCallback, useRef } from 'react';
import { Plant, Log, Task, House, LocalizedString } from '../types';
import { ROOM_TYPES, OUTDOOR_LOCATIONS, getGeminiApiKey } from '../constants';
import { fetchWithAuth } from '../services/api';
import { useAuth } from './AuthContext';
import { useLanguage } from './LanguageContext';
import { translateInput, TARGET_LANGS } from '../services/translationService';
import { sendNotification } from '../services/notifications';
import { generateUUID } from '../services/crypto';

interface PlantContextType {
  plants: Plant[];
  tasks: Task[];
  houses: House[];
  isLoading: boolean;
  isSynced: boolean;
  addPlant: (plant: Plant) => Promise<void>;
  updatePlant: (id: string, updates: Partial<Plant>) => Promise<void>;
  deletePlant: (id: string) => Promise<void>;
  cloneHouse: (sourceId: string, newName: string) => Promise<void>;
  addHouse: (name: string, metadata?: Partial<House>) => Promise<void>;
  updateHouse: (id: string, updates: Partial<House>) => Promise<void>;
  deleteHouse: (id: string) => Promise<void>;
  addLog: (plantId: string, log: Log) => Promise<void>;
  deleteLog: (plantId: string, logId: string) => Promise<void>;
  deleteAllLogs: () => Promise<void>;
  deleteLogsByDay: (date: string) => Promise<void>;
  restoreDemoData: () => void;
  allRooms: string[];
  customRooms: string[];
  addCustomRoom: (name: string) => void;
  removeCustomRoom: (name: string) => void;
  addTask: (task: Task) => Promise<void>;
  updateTask: (id: string, updates: Partial<Task>) => Promise<void>;
  deleteTask: (id: string) => Promise<void>;
  toggleTaskCompletion: (id: string) => Promise<void>;
  refreshAllData: () => Promise<void>;
  getEffectiveApiKey: () => string;
  alertMessage: string | null;
  setAlertMessage: (message: string | null) => void;
  searchFilter: string;
  setSearchFilter: (filter: string) => void;
}

const PlantContext = createContext<PlantContextType | undefined>(undefined);

export const PlantProvider: React.FC<{ children: ReactNode }> = ({ children }) => {
  const { token, user } = useAuth();
  const { lv, t, language } = useLanguage();
  const [plants, setPlants] = useState<Plant[]>([]);
  const [tasks, setTasks] = useState<Task[]>([]);
  const [houses, setHouses] = useState<House[]>([]);
  const [customRooms, setCustomRooms] = useState<string[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [isSynced, setIsSynced] = useState(false);
  const [isPersistenceReady, setIsPersistenceReady] = useState(false);
  const [alertMessage, setAlertMessage] = useState<string | null>(null);
  const [searchFilter, setSearchFilter] = useState('');
  const deletedPlantIdsRef = useRef<Set<string>>(new Set());

  const refreshAllData = useCallback(async () => {
    if (!token) return;
    try {
      const [plantRes, houseRes, taskRes] = await Promise.all([
        fetchWithAuth('/api/plants', token),
        fetchWithAuth('/api/houses', token),
        fetchWithAuth('/api/tasks', token)
      ]);

      if (plantRes.ok) {
        const rawRemotePlants: Plant[] = await plantRes.json();
        if (Array.isArray(rawRemotePlants)) {
          const remotePlants = rawRemotePlants.filter(rp => !deletedPlantIdsRef.current.has(String(rp.id ?? '')));
          const remoteIds = new Set(remotePlants.map(rp => rp.id));
          setPlants(prev => {
            const merged = prev.filter(p => remoteIds.has(p.id) && !deletedPlantIdsRef.current.has(String(p.id ?? '')));
            remotePlants.forEach(remote => {
              const localIdx = merged.findIndex(p => p.id === remote.id);
              if (localIdx === -1) {
                merged.push(remote);
              } else {
                const local = merged[localIdx];
                const localTime = Math.max(new Date(local.updatedAt || 0).getTime(), new Date(local.lastModified || 0).getTime());
                const remoteTime = Math.max(new Date(remote.updatedAt || 0).getTime(), new Date(remote.lastModified || 0).getTime());
                if (remoteTime > localTime) {
                  merged[localIdx] = remote;
                }
              }
            });
            return merged;
          });
        }
      }
      if (houseRes.ok) {
        const remoteHouses: House[] = await houseRes.json();
        if (Array.isArray(remoteHouses)) {
          setHouses(prev => {
            const merged = [...prev];
            remoteHouses.forEach(remote => {
              const localIdx = merged.findIndex(h => h.id === remote.id);
              if (localIdx === -1) {
                merged.push(remote);
              } else {
                merged[localIdx] = remote;
              }
            });
            return merged.filter(h => remoteHouses.some(rh => rh.id === h.id) || h.id.startsWith('h-temp-'));
          });
        }
      }
      if (taskRes.ok) {
        const remoteTasks = await taskRes.json();
        if (Array.isArray(remoteTasks)) setTasks(remoteTasks);
      }
      setIsSynced(true);
    } catch (e) { 
      console.warn("Sync Heartbeat Failed: Proxmox Node Offline."); 
      setIsSynced(false);
    } finally {
      setIsLoading(false);
    }
  }, [token]);

  // Initial Hydration - DISABLED for mobile data integrity (Always verify with server)
  useEffect(() => {
    const hydrate = async () => {
      try {
        console.log("[PlantContext] Initializing... Waiting for server sync.");
      } finally { 
        setIsPersistenceReady(true); 
      }
    };
    hydrate();
  }, []);

  // Sync whenever token or refreshAllData changes; clear state on logout
  useEffect(() => {
    if (token) {
        refreshAllData();
    } else {
        setPlants([]);
        setHouses([]);
        setTasks([]);
        setIsSynced(false);
        setIsLoading(false);
        localStorage.removeItem('verdant_plants_v8');
        localStorage.removeItem('verdant_houses_v8');
        localStorage.removeItem('verdant_tasks_v8');
    }
  }, [token, refreshAllData]);

  // Sync heartbeat every 20 seconds
  useEffect(() => {
    if (!token) return;
    const interval = setInterval(refreshAllData, 20000);
    return () => clearInterval(interval);
  }, [token, refreshAllData]);

  useEffect(() => {
    if (!isPersistenceReady || !token) return;
    try {
      localStorage.setItem('verdant_plants_v8', JSON.stringify(plants));
    } catch {
      try {
        localStorage.removeItem('verdant_plants_v8');
        const lightPlants = plants.map((p) => ({ ...p, images: [] }));
        localStorage.setItem('verdant_plants_v8', JSON.stringify(lightPlants));
      } catch {
        // Ignore storage quota errors; server DB remains authoritative
      }
    }
    try {
      localStorage.setItem('verdant_houses_v8', JSON.stringify(houses));
      localStorage.setItem('verdant_tasks_v8', JSON.stringify(tasks));
    } catch {
      // Ignore storage quota errors
    }
  }, [plants, houses, tasks, isPersistenceReady, token]);

  const lastThirstyNotifyKeyRef = useRef<string>('');

  // Automated Thirsty Plant Notifications
  useEffect(() => {
    if (!isPersistenceReady || plants.length === 0) return;
    
    const checkThirstyPlants = () => {
      const thirstyPlants = plants.filter(plant => {
        // Simple check: if lastWatered + interval < now
        if (!plant.lastWatered || !plant.wateringInterval) return false;
        const last = new Date(plant.lastWatered);
        const next = new Date(last.getTime() + plant.wateringInterval * 24 * 60 * 60 * 1000);
        return next < new Date();
      });

      const key = thirstyPlants.map(p => p.id).sort().join(',');
      if (thirstyPlants.length > 0 && key !== lastThirstyNotifyKeyRef.current) {
        lastThirstyNotifyKeyRef.current = key;
        const names = thirstyPlants.map(p => lv(p.nickname)).join(', ');
        sendNotification(t('app_name'), {
          body: thirstyPlants.length === 1 
            ? t('notification_thirsty_single', { name: names })
            : t('notification_thirsty_multiple', { count: thirstyPlants.length.toString() }),
          icon: '/logo.svg'
        });
      } else if (thirstyPlants.length === 0) {
        lastThirstyNotifyKeyRef.current = '';
      }
    };

    // Check once on load/sync
    const timeout = setTimeout(checkThirstyPlants, 5000);
    return () => clearTimeout(timeout);
  }, [plants, isPersistenceReady, lv, t]);

  const generateAutomatedTasks = async (plant: Plant) => {
    const newTasks: Task[] = [];
    const now = new Date();

    // 1. Rotation Task
    const lightAdvice = lv(plant.lightAdvice).toLowerCase();
    const hasRotationAdvice = lightAdvice.includes('rotate') || lightAdvice.includes('weekly');
    const rotationInterval = plant.rotationFrequency || (hasRotationAdvice ? 7 : null);

    if (rotationInterval) {
      newTasks.push({
        id: `t-rotate-${plant.id}-${generateUUID()}`,
        plantIds: [plant.id],
        type: 'GENERAL',
        title: { en: `Rotate ${lv(plant.nickname)}`, fr: `Pivoter ${lv(plant.nickname)}` },
        description: { 
          en: `Rotate every ${rotationInterval} days for even growth.`, 
          fr: `Pivoter tous les ${rotationInterval} jours pour une croissance uniforme.` 
        },
        date: new Date(now.getTime() + rotationInterval * 24 * 60 * 60 * 1000).toISOString(),
        completed: false,
        recurrence: rotationInterval === 7 ? { type: 'WEEKLY', dayOfWeek: now.getDay() } : { type: 'DAILY' },
        houseId: plant.houseId
      });
    }

    // 2. Fertilizing Task (Monthly)
    const nutritionAdvice = lv(plant.nutritionAdvice).toLowerCase();
    if (nutritionAdvice.includes('fertilize') || nutritionAdvice.includes('month')) {
      newTasks.push({
        id: `t-fert-${plant.id}-${generateUUID()}`,
        plantIds: [plant.id],
        type: 'FERTILIZE',
        title: { en: `Fertilize ${lv(plant.nickname)}`, fr: `Fertiliser ${lv(plant.nickname)}` },
        description: { en: lv(plant.nutritionAdvice), fr: lv(plant.nutritionAdvice) },
        date: new Date(now.getTime() + 30 * 24 * 60 * 60 * 1000).toISOString(),
        completed: false,
        recurrence: { type: 'MONTHLY', dayOfMonth: now.getDate() },
        houseId: plant.houseId
      });
    }

    // 3. Repotting Task
    if (plant.repottingFrequency && plant.lastPotSize && !isNaN(parseInt(plant.lastPotSize))) {
      const currentSize = plant.lastPotSize.toLowerCase().endsWith('cm') ? plant.lastPotSize.replace(/cm$/i, ' cm') : `${plant.lastPotSize} cm`;
      const nextSize = `${parseInt(plant.lastPotSize) + 2} cm`;
      newTasks.push({
        id: `t-repot-${plant.id}-${generateUUID()}`,
        plantIds: [plant.id],
        type: 'REPOT',
        title: { en: `Repot ${lv(plant.nickname)}`, fr: `Rempoter ${lv(plant.nickname)}` },
        description: { 
          en: `Recommended pot size: ${nextSize} (Current: ${currentSize})`,
          fr: `Taille de pot recommandée: ${nextSize} (Actuel: ${currentSize})`
        },
        date: new Date(now.getTime() + (plant.repottingFrequency * 30 * 24 * 60 * 60 * 1000)).toISOString(),
        completed: false,
        recurrence: { type: 'NONE' },
        houseId: plant.houseId
      });
    }

    // 4. Watering Task - Removed as requested, watering is handled in CareSchedule
    /*
    if (plant.wateringInterval) {
      newTasks.push({
        id: `t-water-${plant.id}-${generateUUID()}`,
        plantIds: [plant.id],
        type: 'WATER',
        title: { en: `Water ${lv(plant.nickname)}`, fr: `Arroser ${lv(plant.nickname)}` },
        description: { en: `Standard interval: ${plant.wateringInterval} days`, fr: `Intervalle standard: ${plant.wateringInterval} jours` },
        date: new Date(now.getTime() + (plant.wateringInterval * 24 * 60 * 60 * 1000)).toISOString(),
        completed: false,
        recurrence: { type: 'DAILY' }, // We use DAILY but it's actually interval-based, simplified for now
        houseId: plant.houseId
      });
    }
    */

    if (newTasks.length > 0) {
      setTasks(prev => [...newTasks, ...prev]);
      if (token) {
        // Parallelize task synchronization to speed up the process
        Promise.all(newTasks.map(task => 
          fetchWithAuth('/api/tasks', token, { method: 'POST', body: JSON.stringify(task) })
        )).catch(e => console.error("Failed to sync some automated tasks:", e));
      }
    }
  };

  const addPlant = async (plant: Plant) => {
    setPlants(p => [plant, ...p]);
    await generateAutomatedTasks(plant);
    if (token) {
      try {
        await fetchWithAuth('/api/plants', token, { 
          method: 'POST', 
          body: JSON.stringify(plant) 
        });
      } catch (e) {
        console.error("Failed to sync new plant:", e);
      }
    }
    setAlertMessage(t('log_alert_message').replace('{action}', t('menu_my_plants')).replace('{date}', new Date().toLocaleDateString()));
    setTimeout(() => setAlertMessage(null), 3000);
  };

  const updatePlant = async (id: string, updates: Partial<Plant>) => {
    if (deletedPlantIdsRef.current.has(id)) {
      console.warn("Ignoring updatePlant for deleted specimen:", id);
      return;
    }
    console.log("updatePlant called", { id, updates });
    const plant = plants.find(p => p.id === id);
    if (!plant) {
        console.warn("Plant not found for update:", id);
        return;
    }

    const updatedPlant = { ...plant, ...updates, lastModified: new Date().toISOString() };
    console.log("Updated plant object:", updatedPlant);
    setPlants(prev => prev.map(p => p.id === id ? updatedPlant : p));
    
    // If key fields changed, regenerate tasks (simple approach: delete old auto-tasks and create new ones)
    const keyFields = ['repottingFrequency', 'lastPotSize', 'wateringInterval', 'lightAdvice', 'nutritionAdvice'];
    const hasKeyChanges = keyFields.some(f => updates[f as keyof Plant] !== undefined);
    
    if (hasKeyChanges) {
      console.log("Key fields changed, regenerating tasks...");
      const staleAutoTasks = tasks.filter(t => t.plantIds.includes(id) && !t.completed && (t.id.startsWith('t-repot-') || t.id.startsWith('t-rotate-') || t.id.startsWith('t-fert-') || t.id.startsWith('t-water-')));
      const staleIds = new Set(staleAutoTasks.map(t => t.id));
      setTasks(prev => prev.filter(t => !staleIds.has(t.id)));
      if (token) {
        await Promise.all(staleAutoTasks.map(st => fetchWithAuth(`/api/tasks/${encodeURIComponent(st.id)}`, token, { method: 'DELETE' }).catch(() => {})));
      }
      await generateAutomatedTasks(updatedPlant);
    }

    if (token && !deletedPlantIdsRef.current.has(id)) {
      console.log("Syncing update to server...");
      try {
        const response = await fetchWithAuth('/api/plants', token, { 
          method: 'POST', 
          body: JSON.stringify(updatedPlant) 
        });
        console.log("Server response for plant update:", response.status);
      } catch (e) {
        console.error("Failed to sync plant update:", e);
      }
    } else if (!token) {
        console.warn("No token available for sync");
    }
    setAlertMessage(t('log_alert_message').replace('{action}', t('menu_my_plants')).replace('{date}', new Date().toLocaleDateString()));
    setTimeout(() => setAlertMessage(null), 3000);
  };

  const deletePlant = async (id: string) => {
    const key = String(id ?? '');
    deletedPlantIdsRef.current.add(key);
    setPlants(p => p.filter(x => String(x.id ?? '') !== key));
    setTasks(prev =>
      prev
        .map(task => ({
          ...task,
          plantIds: (task.plantIds || []).filter(pid => String(pid ?? '') !== key),
        }))
        .filter(task => task.plantIds.length > 0),
    );

    if (!token) return;

    try {
      let res = await fetchWithAuth('/api/plants/delete', token, {
        method: 'POST',
        body: JSON.stringify({ id }),
      });

      // Fallback for older server instances that only expose DELETE /api/plants/:id
      if (res.status === 404 && key) {
        res = await fetchWithAuth(`/api/plants/${encodeURIComponent(key)}`, token, {
          method: 'DELETE',
        });
      }

      if (!res.ok) {
        const errBody = await res.json().catch(() => ({}));
        deletedPlantIdsRef.current.delete(key);
        setAlertMessage(
          errBody?.error === 'INSUFFICIENT_CLEARANCE'
            ? 'You do not have permission to delete this plant.'
            : `Failed to delete plant (${errBody?.error || res.status}).`,
        );
        setTimeout(() => setAlertMessage(null), 5000);
        await refreshAllData();
        return;
      }

      setTimeout(() => {
        deletedPlantIdsRef.current.delete(key);
      }, 8000);
    } catch (e) {
      console.error('Failed to delete plant:', e);
      deletedPlantIdsRef.current.delete(key);
      setAlertMessage('Network error while deleting plant. Please try again.');
      setTimeout(() => setAlertMessage(null), 5000);
      await refreshAllData();
    }
  };

  const addHouse = async (name: string, metadata?: Partial<House>) => {
    console.log("[PlantContext] addHouse called with name:", name);
    try {
        // 1. Localize the house name via AI
        let localizedName: LocalizedString;
        try {
            console.log("[PlantContext] Translating house name...");
            localizedName = await translateInput(name);
            console.log("[PlantContext] Translated name:", localizedName);
        } catch (e) {
            console.warn("[PlantContext] Translation failed, using original name:", e);
            // Fallback: use the original name for all languages
            localizedName = { en: name } as any;
            TARGET_LANGS.forEach(lang => {
                if (lang !== 'en') localizedName[lang] = name;
            });
        }
        
        // 2. Create the internal object with a temporary ID prefix
        const newH: House = { 
          ...metadata,
          id: `h-temp-${generateUUID()}`, 
          name: localizedName, 
          createdAt: new Date().toISOString() 
        };
            
        console.log("[PlantContext] New house object created:", newH);

        // 3. Update local state for immediate UI feedback
        setHouses(prev => [...prev, newH]);
        
        // 4. Force synchronization with Proxmox node
        if (token) {
            console.log("[PlantContext] Token present, sending POST to /api/houses...");
            try {
                const response = await fetchWithAuth('/api/houses', token, { 
                    method: 'POST', 
                    body: JSON.stringify(newH) 
                });
                console.log("[PlantContext] API Response Status:", response.status);
                if (!response.ok) {
                    const errText = await response.text();
                    console.error("[PlantContext] Server rejected house creation:", errText);
                    throw new Error(`Server rejected house creation protocol: ${errText}`);
                }
                
                console.log("[PlantContext] House creation successful on server.");
                // Wait a brief moment for the DB to settle before refreshing
                setTimeout(() => {
                    console.log("[PlantContext] Refreshing all data...");
                    refreshAllData();
                }, 500);
            } catch (e) {
                console.error("[PlantContext] House Creation Sync Error:", e);
                // Rollback local state if server fails
                setHouses(prev => prev.filter(h => h.id !== newH.id));
                throw e;
            }
        } else {
            console.warn("[PlantContext] No token available for sync.");
        }
    } catch (e) {
        console.error("[PlantContext] addHouse Error:", e);
        throw e;
    }
  };

  const updateHouse = async (id: string, updates: Partial<House>) => {
      const house = houses.find(h => h.id === id);
      if (!house) return;
      
      const updatedHouse = { ...house, ...updates };
      setHouses(prev => prev.map(h => h.id === id ? updatedHouse : h));
      
      if (token) {
          fetchWithAuth('/api/houses', token, { method: 'POST', body: JSON.stringify(updatedHouse) });
      }
  };

  const deleteHouse = async (id: string) => {
    if (!token) throw new Error("Authentication token not found.");
    try {
      const response = await fetchWithAuth(`/api/houses/${id}`, token, { method: 'DELETE' });
      if (!response.ok) {
        throw new Error(`Server-side deletion failed with status: ${response.status}`);
      }
      await refreshAllData();
    } catch (error) {
      console.error("Error during house deletion:", error);
      throw error;
    }
  };

  const addTask = async (task: Task) => {
    setTasks(prev => [task, ...prev]);
    if (token) await fetchWithAuth('/api/tasks', token, { method: 'POST', body: JSON.stringify(task) });
  };

  const updateTask = async (id: string, updates: Partial<Task>) => {
    const task = tasks.find(t => t.id === id);
    if (!task) return;
    
    const updatedTask = { ...task, ...updates };
    setTasks(prev => prev.map(t => t.id === id ? updatedTask : t));
    
    if (token) {
        fetchWithAuth('/api/tasks', token, { method: 'POST', body: JSON.stringify(updatedTask) });
    }
  };

  const deleteTask = async (id: string) => { 
    setTasks(p => p.filter(t => t.id !== id)); 
    if (token) await fetchWithAuth(`/api/tasks/${id}`, token, { method: 'DELETE' });
  };

  const toggleTaskCompletion = async (id: string) => {
    const task = tasks.find(t => t.id === id);
    if (!task) return;
    
    const isCompleting = !task.completed;
    const updatedTask = { 
        ...task, 
        completed: isCompleting, 
        completedAt: isCompleting ? new Date().toISOString() : undefined 
    };
    
    setTasks(prev => prev.map(t => t.id === id ? updatedTask : t));
    
    // Add to history when a task is completed
    if (isCompleting && task.plantIds.length > 0) {
      const logTypeMap: Record<string, any> = {
        'WATER': 'WATER',
        'FERTILIZE': 'FERTILIZED',
        'REPOT': 'REPOTTED',
        'PRUNE': 'PRUNED',
        'GENERAL': 'NOTE'
      };

      for (const plantId of task.plantIds) {
        await addLog(plantId, {
          id: `l-auto-${generateUUID()}`,
          date: new Date().toISOString(),
          type: logTypeMap[task.type || 'GENERAL'] || 'NOTE',
          localizedNote: task.title // Use task title as log note (already localized)
        });
      }
    }

    if (token) {
        fetchWithAuth('/api/tasks', token, { method: 'POST', body: JSON.stringify(updatedTask) });
    }
  };

  const getEffectiveApiKey = useCallback(() => {
    if (user?.personalAiKey && user.personalAiKey.trim().length > 0) {
      return user.personalAiKey.trim();
    }
    return getGeminiApiKey();
  }, [user]);

  const addLog = async (plantId: string, log: Log) => {
    const plant = plants.find(p => p.id === plantId);
    if (!plant) return;
    
    // 1. Update local state IMMEDIATELY for instant UI feedback
    const initialLog = { ...log };
    const initialPlantUpdate = {
        ...plant,
        logs: [initialLog, ...(plant.logs || [])],
        lastWatered: initialLog.type === 'WATER' ? initialLog.date : plant.lastWatered,
        lastRotated: initialLog.type === 'ROTATED' ? initialLog.date : plant.lastRotated,
        lastModified: new Date().toISOString()
    };
    setPlants(prev => prev.map(p => p.id === plantId ? initialPlantUpdate : p));

    // 2. Handle translations and server sync
    let finalLog = { ...initialLog };
    const currentLangs = Object.keys(finalLog.localizedNote || {}).filter(k => TARGET_LANGS.includes(k));
    if (currentLangs.length < TARGET_LANGS.length) {
      let textToTranslate = '';
      if (finalLog.localizedNote) {
        textToTranslate = (finalLog.localizedNote as any)[language] || finalLog.localizedNote.en || Object.values(finalLog.localizedNote)[0] as string;
      } else {
        const noteKey = log.type === 'NEW_LEAF' ? 'log_new_leaf' : ('log_' + log.type.toLowerCase() + '_manual');
        textToTranslate = t(noteKey as any);
      }

      if (textToTranslate) {
        try {
          finalLog.localizedNote = await translateInput(textToTranslate, language, getEffectiveApiKey());
          setPlants(prev => prev.map(p => {
            if (p.id === plantId) {
              return {
                ...p,
                logs: (p.logs || []).map(l => l.id === finalLog.id ? finalLog : l)
              };
            }
            return p;
          }));
        } catch (e) {
          console.warn("Auto-translation failed in addLog:", e);
          if (!finalLog.localizedNote) {
            finalLog.localizedNote = { en: textToTranslate, [language]: textToTranslate };
          }
        }
      }
    }

    if (token) {
      let syncPlant: Plant | null = null;
      setPlants(prev => prev.map(p => {
        if (p.id === plantId) {
          syncPlant = {
            ...p,
            logs: (p.logs || []).map(l => l.id === finalLog.id ? finalLog : l),
            lastModified: new Date().toISOString()
          };
          return syncPlant;
        }
        return p;
      }));
      const payload = syncPlant || {
        ...initialPlantUpdate,
        logs: (initialPlantUpdate.logs || []).map(l => l.id === finalLog.id ? finalLog : l),
        lastModified: new Date().toISOString()
      };
      try {
        await fetchWithAuth('/api/plants', token, {
          method: 'POST',
          body: JSON.stringify(payload)
        });
      } catch (e) {
        console.error("Failed to sync log addition:", e);
      }
    }
  };
  
  const deleteLog = async (plantId: string, logId: string) => {
    const plant = plants.find(p => p.id === plantId);
    if (!plant) return;

    const updatedPlant = {
      ...plant,
      logs: (plant.logs || []).filter(l => l.id !== logId),
      lastModified: new Date().toISOString()
    };

    // Update local state immediately
    setPlants(prev => prev.map(p => p.id === plantId ? updatedPlant : p));

    // Sync to server
    if (token) {
      fetchWithAuth('/api/plants', token, { 
        method: 'POST', 
        body: JSON.stringify(updatedPlant) 
      }).catch(e => console.error("Failed to sync log deletion:", e));
    }
  };

  const deleteAllLogs = async () => {
    const updatedPlants = plants.map(p => ({ ...p, logs: [], lastModified: new Date().toISOString() }));
    setPlants(updatedPlants);
    if (token) {
      try {
        const res = await fetchWithAuth('/api/logs/clear', token, { method: 'POST' });
        if (!res.ok) throw new Error(`HTTP_${res.status}`);
      } catch (e) {
        console.error("Failed to clear logs on server:", e);
        await refreshAllData();
      }
    }
  };

  const deleteLogsByDay = async (date: string) => {
    const updatedPlants = plants.map(p => ({
      ...p,
      logs: (p.logs || []).filter(l => !l.date.startsWith(date)),
      lastModified: new Date().toISOString()
    }));
    setPlants(updatedPlants);
    if (token) {
      try {
        const res = await fetchWithAuth('/api/logs/clear-day', token, { method: 'POST', body: JSON.stringify({ date }) });
        if (!res.ok) throw new Error(`HTTP_${res.status}`);
      } catch (e) {
        console.error("Failed to clear day logs on server:", e);
        await refreshAllData();
      }
    }
  };

  const cloneHouse = async (s: string, n: string) => {}; 
  const addCustomRoom = (name: string) => { setCustomRooms(prev => [...new Set([...prev, name])]); };
  const removeCustomRoom = (name: string) => { setCustomRooms(prev => prev.filter(r => r !== name)); };
  const restoreDemoData = () => {};
  const allRooms = Array.from(new Set([...ROOM_TYPES, ...OUTDOOR_LOCATIONS, ...customRooms]));

  return (
    <PlantContext.Provider value={{ 
        plants, tasks, houses, isLoading, isSynced, addPlant, updatePlant, deletePlant, 
        addLog, deleteLog, deleteAllLogs, deleteLogsByDay, restoreDemoData, allRooms, addHouse, updateHouse, deleteHouse, cloneHouse,
        customRooms, addCustomRoom, removeCustomRoom, addTask, updateTask, deleteTask, toggleTaskCompletion,
        refreshAllData, getEffectiveApiKey,
        alertMessage,
        setAlertMessage,
        searchFilter,
        setSearchFilter
    }}>
      {children}
    </PlantContext.Provider>
  );
};

export const usePlants = () => {
  const context = useContext(PlantContext);
  if (!context) throw new Error('usePlants must be used within a PlantProvider');
  return context;
};
