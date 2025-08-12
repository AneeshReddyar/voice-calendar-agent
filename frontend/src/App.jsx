import React, { useState, useRef, useEffect } from 'react';
import { Mic, MicOff, Calendar, Volume2, VolumeX } from 'lucide-react';

const VoiceCalendarAgent = () => {
  const [isListening, setIsListening] = useState(false);
  const [isConnected, setIsConnected] = useState(false);
  const [transcript, setTranscript] = useState('');
  const [response, setResponse] = useState('');
  const [isProcessing, setIsProcessing] = useState(false);
  const [connectionStatus, setConnectionStatus] = useState('Disconnected');
  const [isAgentSpeaking, setIsAgentSpeaking] = useState(false);
  const [welcomeShown, setWelcomeShown] = useState(false);
  
  const recognitionRef = useRef(null);
  const synthRef = useRef(null);
  const wsRef = useRef(null);
  const silenceTimerRef = useRef(null);

  // Initialize speech synthesis
  useEffect(() => {
    if ('speechSynthesis' in window) {
      synthRef.current = window.speechSynthesis;
    }
  }, []);

  // Initialize WebSocket connection
  const connectToBackend = async () => {
    try {
      setConnectionStatus('Connecting...');
      wsRef.current = new WebSocket('ws://localhost:8081');
      
      wsRef.current.onopen = () => {
        setIsConnected(true);
        setConnectionStatus('Connected');
        console.log('Connected to backend');
      };

      wsRef.current.onmessage = (event) => {
        const data = JSON.parse(event.data);
        
        if (data.type === 'welcome' && !welcomeShown) {
          setResponse('Hi! I can help you schedule calendar events. Click the microphone and tell me what you\'d like to schedule.');
          setWelcomeShown(true);
          
          if (synthRef.current) {
            const utterance = new SpeechSynthesisUtterance('Hi! I can help you schedule calendar events. Click the microphone and tell me what you\'d like to schedule.');
            utterance.rate = 0.9;
            utterance.pitch = 1;
            utterance.volume = 1;
            
            utterance.onstart = () => setIsAgentSpeaking(true);
            utterance.onend = () => setIsAgentSpeaking(false);
            
            synthRef.current.speak(utterance);
          }
        }
        
        if (data.type === 'response' || data.type === 'event_created') {
          setResponse(data.message);
          setIsProcessing(false);
          
          if (synthRef.current && data.message) {
            const utterance = new SpeechSynthesisUtterance(data.message);
            utterance.rate = 0.9;
            utterance.pitch = 1;
            utterance.volume = 1;
            
            utterance.onstart = () => setIsAgentSpeaking(true);
            utterance.onend = () => setIsAgentSpeaking(false);
            
            synthRef.current.speak(utterance);
          }
        }
        
        if (data.type === 'error') {
          setResponse(data.message);
          setIsProcessing(false);
          setIsAgentSpeaking(false);
        }
      };

      wsRef.current.onclose = () => {
        setIsConnected(false);
        setConnectionStatus('Disconnected');
        console.log('Disconnected from backend');
        
        setTimeout(() => {
          if (!isConnected) {
            connectToBackend();
          }
        }, 3000);
      };

      wsRef.current.onerror = (error) => {
        console.error('WebSocket error:', error);
        setConnectionStatus('Error');
        setIsConnected(false);
      };

    } catch (error) {
      console.error('Connection error:', error);
      setConnectionStatus('Error');
      
      setTimeout(() => {
        connectToBackend();
      }, 3000);
    }
  };

  // Send message to backend
  const sendMessageToBackend = (message) => {
    if (wsRef.current && wsRef.current.readyState === WebSocket.OPEN && message.trim()) {
      console.log('Sending to backend:', message);
      setIsProcessing(true);
      wsRef.current.send(JSON.stringify({
        type: 'voice_input',
        message: message.trim()
      }));
    }
  };

  // Handle silence detection
  const handleSilence = (finalTranscript) => {
    if (silenceTimerRef.current) {
      clearTimeout(silenceTimerRef.current);
    }

    if (finalTranscript.trim().length > 0) {
      silenceTimerRef.current = setTimeout(() => {
        sendMessageToBackend(finalTranscript);
        stopListening();
      }, 1500);
    }
  };

  // Initialize speech recognition
  const initializeSpeechRecognition = () => {
    if ('webkitSpeechRecognition' in window || 'SpeechRecognition' in window) {
      const SpeechRecognition = window.SpeechRecognition || window.webkitSpeechRecognition;
      recognitionRef.current = new SpeechRecognition();
      
      recognitionRef.current.continuous = true;
      recognitionRef.current.interimResults = true;
      recognitionRef.current.lang = 'en-US';
      recognitionRef.current.maxAlternatives = 1;

      recognitionRef.current.onstart = () => {
        setIsListening(true);
        setTranscript('');
        setResponse('');
      };

      recognitionRef.current.onresult = (event) => {
        let interimTranscript = '';
        let finalTranscript = '';

        for (let i = event.resultIndex; i < event.results.length; i++) {
          const transcript = event.results[i][0].transcript;
          if (event.results[i].isFinal) {
            finalTranscript += transcript;
          } else {
            interimTranscript += transcript;
          }
        }

        const fullTranscript = finalTranscript + interimTranscript;
        setTranscript(fullTranscript);

        if (finalTranscript.trim()) {
          handleSilence(finalTranscript);
        }
      };

      recognitionRef.current.onerror = (event) => {
        console.error('Speech recognition error:', event.error);
        
        if (event.error === 'not-allowed' || event.error === 'permission-denied') {
          setResponse('Microphone permission denied. Please allow microphone access.');
          setIsListening(false);
        } else if (event.error === 'audio-capture') {
          setResponse('No microphone found. Please check your microphone connection.');
          setIsListening(false);
        } else if (event.error === 'network') {
          setResponse('Network error. Please check your internet connection.');
          setIsListening(false);
        } else if (event.error !== 'no-speech' && event.error !== 'aborted') {
          console.log('Recognition error:', event.error);
        }
      };

      recognitionRef.current.onend = () => {
        setIsListening(false);
        if (silenceTimerRef.current) {
          clearTimeout(silenceTimerRef.current);
        }
      };
    } else {
      setResponse('Speech recognition is not supported in this browser. Please use Chrome, Edge, or Safari.');
    }
  };

  const startListening = () => {
    if (recognitionRef.current && !isListening && isConnected && !isAgentSpeaking) {
      try {
        setTranscript('');
        setResponse('');
        setIsProcessing(false);
        
        if (silenceTimerRef.current) {
          clearTimeout(silenceTimerRef.current);
        }
        
        recognitionRef.current.start();
      } catch (error) {
        console.error('Error starting speech recognition:', error);
        setResponse('Failed to start speech recognition. Please try again.');
      }
    }
  };

  const stopListening = () => {
    if (recognitionRef.current && isListening) {
      try {
        if (silenceTimerRef.current) {
          clearTimeout(silenceTimerRef.current);
        }
        
        if (transcript.trim()) {
          sendMessageToBackend(transcript);
        }
        
        recognitionRef.current.stop();
      } catch (error) {
        console.error('Error stopping speech recognition:', error);
      }
    }
  };

  const toggleListening = () => {
    if (!isConnected) {
      setResponse('Please wait for backend connection.');
      return;
    }

    if (isAgentSpeaking) {
      setResponse('Please wait for me to finish speaking.');
      return;
    }

    if (isListening) {
      stopListening();
    } else {
      if (navigator.mediaDevices && navigator.mediaDevices.getUserMedia) {
        navigator.mediaDevices.getUserMedia({ audio: true })
          .then(() => startListening())
          .catch((error) => {
            console.error('Microphone permission denied:', error);
            setResponse('Microphone access is required. Please allow microphone permissions.');
          });
      } else {
        startListening();
      }
    }
  };

  const stopSpeaking = () => {
    if (synthRef.current) {
      synthRef.current.cancel();
      setIsAgentSpeaking(false);
    }
  };

  // Initialize on component mount
  useEffect(() => {
    initializeSpeechRecognition();
    connectToBackend();

    return () => {
      if (silenceTimerRef.current) {
        clearTimeout(silenceTimerRef.current);
      }
      if (wsRef.current) {
        wsRef.current.close();
      }
      if (recognitionRef.current) {
        recognitionRef.current.stop();
      }
      if (synthRef.current) {
        synthRef.current.cancel();
      }
    };
  }, []);

  const canUseMicrophone = isConnected && !isAgentSpeaking && !isProcessing;

  return (
    <div className="min-h-screen bg-gradient-to-br from-blue-900 via-purple-900 to-indigo-900 flex items-center justify-center p-4">
      <div className="max-w-2xl w-full">
        {/* Header */}
        <div className="text-center mb-8">
          <div className="flex items-center justify-center gap-3 mb-4">
            <Calendar className="w-12 h-12 text-blue-300" />
            <h1 className="text-4xl font-bold text-white">Voice Calendar</h1>
          </div>
          <p className="text-blue-200 text-lg">Schedule events with your voice</p>
        </div>

        {/* Connection Status */}
        <div className="bg-white/10 backdrop-blur-md rounded-2xl p-6 mb-6 border border-white/20">
          <div className="flex items-center justify-between">
            <span className="text-white font-medium">Status:</span>
            <div className="flex items-center gap-2">
              <div className={`w-3 h-3 rounded-full ${
                isConnected ? 'bg-green-400' : 'bg-red-400'
              }`} />
              <span className={`font-medium ${
                isConnected ? 'text-green-300' : 'text-red-300'
              }`}>
                {connectionStatus}
              </span>
            </div>
          </div>
        </div>

        {/* Main Control Panel */}
        <div className="bg-white/10 backdrop-blur-md rounded-3xl p-8 border border-white/20 shadow-2xl">
          {/* Voice Controls */}
          <div className="flex justify-center gap-4 mb-8">
            <button
              onClick={toggleListening}
              disabled={!canUseMicrophone}
              className={`relative p-6 rounded-full transition-all duration-300 transform hover:scale-105 ${
                isListening 
                  ? 'bg-red-500 hover:bg-red-600' 
                  : 'bg-blue-500 hover:bg-blue-600'
              } shadow-lg disabled:opacity-50 disabled:cursor-not-allowed`}
            >
              {isListening ? (
                <MicOff className="w-8 h-8 text-white" />
              ) : (
                <Mic className="w-8 h-8 text-white" />
              )}
              {isListening && (
                <div className="absolute inset-0 rounded-full bg-red-400 animate-ping opacity-75" />
              )}
            </button>
            
            <button
              onClick={stopSpeaking}
              disabled={!isAgentSpeaking}
              className="p-6 rounded-full bg-purple-500 hover:bg-purple-600 shadow-lg transition-all duration-300 transform hover:scale-105 disabled:opacity-50"
            >
              <VolumeX className="w-8 h-8 text-white" />
            </button>
          </div>

          {/* Status Indicator */}
          <div className="text-center mb-6">
            {isAgentSpeaking && (
              <div className="flex items-center justify-center gap-2 text-purple-300 animate-pulse">
                <Volume2 className="w-4 h-4" />
                <span className="font-medium">Assistant speaking...</span>
              </div>
            )}
            {isListening && !isProcessing && (
              <div className="flex items-center justify-center gap-2 text-green-300 animate-pulse">
                <div className="w-2 h-2 bg-green-400 rounded-full animate-bounce" />
                <span className="font-medium">Listening...</span>
                <div className="w-2 h-2 bg-green-400 rounded-full animate-bounce" style={{animationDelay: '0.2s'}} />
              </div>
            )}
            {isProcessing && (
              <div className="flex items-center justify-center gap-2 text-yellow-300">
                <div className="w-2 h-2 bg-yellow-400 rounded-full animate-spin" />
                <span className="font-medium">Processing...</span>
              </div>
            )}
            {!isAgentSpeaking && !isListening && !isProcessing && canUseMicrophone && (
              <div className="text-blue-300">
                <span className="font-medium">Ready to listen</span>
              </div>
            )}
          </div>

          {/* Transcript Display */}
          {transcript && (
            <div className="bg-white/5 rounded-2xl p-4 mb-6 border border-white/10">
              <h3 className="text-white font-medium mb-2 flex items-center gap-2">
                <Mic className="w-4 h-4" />
                You said:
              </h3>
              <p className="text-blue-200">{transcript}</p>
            </div>
          )}

          {/* Response Display */}
          {response && (
            <div className="bg-white/5 rounded-2xl p-4 border border-white/10">
              <h3 className="text-white font-medium mb-2 flex items-center gap-2">
                <Volume2 className="w-4 h-4" />
                Assistant:
              </h3>
              <p className="text-green-200">{response}</p>
            </div>
          )}

          {/* Instructions */}
          <div className="mt-8 text-center">
            <p className="text-blue-300 text-sm mb-4">
              {!isConnected 
                ? "Connecting to backend server..." 
                : "Click the microphone and say something like: 'Schedule a meeting with John tomorrow at 3 PM'"
              }
            </p>
            
            <div className="bg-white/5 rounded-lg p-3">
              <p className="text-blue-400 text-xs mb-2">How it works:</p>
              <ul className="text-xs text-gray-300 text-left space-y-1">
                <li>• Click the microphone to start speaking</li>
                <li>• Your speech is processed after you pause</li>
                <li>• Wait for the assistant to finish before speaking again</li>
                <li>• Microphone is disabled while assistant is speaking</li>
              </ul>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};

export default VoiceCalendarAgent;