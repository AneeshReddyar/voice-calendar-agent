import React, { useState, useRef, useEffect } from 'react';
import { Mic, MicOff, Calendar, Volume2, VolumeX } from 'lucide-react';

const VoiceCalendarAgent = () => {
  const [isListening, setIsListening] = useState(false);
  const [isConnected, setIsConnected] = useState(false);
  const [transcript, setTranscript] = useState('');
  const [response, setResponse] = useState('');
  const [isProcessing, setIsProcessing] = useState(false);
  const [connectionStatus, setConnectionStatus] = useState('Disconnected');
  
  const recognitionRef = useRef(null);
  const synthRef = useRef(null);
  const wsRef = useRef(null);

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
      // Replace with your backend URL
      wsRef.current = new WebSocket('ws://localhost:8080');
      
      wsRef.current.onopen = () => {
        setIsConnected(true);
        setConnectionStatus('Connected');
        console.log('Connected to backend');
      };

      wsRef.current.onmessage = (event) => {
        const data = JSON.parse(event.data);
        
        if (data.type === 'response') {
          setResponse(data.message);
          setIsProcessing(false);
          
          // Speak the response
          if (synthRef.current && data.message) {
            const utterance = new SpeechSynthesisUtterance(data.message);
            utterance.rate = 0.9;
            utterance.pitch = 1;
            utterance.volume = 1;
            synthRef.current.speak(utterance);
          }
        }
        
        if (data.type === 'event_created') {
          setResponse(data.message + ' Event created successfully!');
        }
      };

      wsRef.current.onclose = () => {
        setIsConnected(false);
        setConnectionStatus('Disconnected');
        console.log('Disconnected from backend');
      };

      wsRef.current.onerror = (error) => {
        console.error('WebSocket error:', error);
        setConnectionStatus('Error');
      };

    } catch (error) {
      console.error('Connection error:', error);
      setConnectionStatus('Error');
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

      recognitionRef.current.onstart = () => {
        setIsListening(true);
        setTranscript('');
        console.log('Speech recognition started');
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

        setTranscript(finalTranscript + interimTranscript);

        // Send final transcript to backend
        if (finalTranscript && wsRef.current && wsRef.current.readyState === WebSocket.OPEN) {
          setIsProcessing(true);
          wsRef.current.send(JSON.stringify({
            type: 'voice_input',
            message: finalTranscript
          }));
        }
      };

      recognitionRef.current.onerror = (event) => {
        console.error('Speech recognition error:', event.error);
        setIsListening(false);
      };

      recognitionRef.current.onend = () => {
        setIsListening(false);
      };
    }
  };

  const startListening = () => {
    if (recognitionRef.current && !isListening) {
      recognitionRef.current.start();
    }
  };

  const stopListening = () => {
    if (recognitionRef.current && isListening) {
      recognitionRef.current.stop();
    }
  };

  const toggleListening = () => {
    if (isListening) {
      stopListening();
    } else {
      startListening();
    }
  };

  const stopSpeaking = () => {
    if (synthRef.current) {
      synthRef.current.cancel();
    }
  };

  // Initialize everything on component mount
  useEffect(() => {
    initializeSpeechRecognition();
    connectToBackend();

    return () => {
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

  return (
    <div className="min-h-screen bg-gradient-to-br from-blue-900 via-purple-900 to-indigo-900 flex items-center justify-center p-4">
      <div className="max-w-2xl w-full">
        {/* Header */}
        <div className="text-center mb-8">
          <div className="flex items-center justify-center gap-3 mb-4">
            <Calendar className="w-12 h-12 text-blue-300" />
            <h1 className="text-4xl font-bold text-white">Voice Calendar Agent</h1>
          </div>
          <p className="text-blue-200 text-lg">
            Tell me about events you'd like to schedule
          </p>
        </div>

        {/* Connection Status */}
        <div className="bg-white/10 backdrop-blur-md rounded-2xl p-6 mb-6 border border-white/20">
          <div className="flex items-center justify-between">
            <span className="text-white font-medium">Backend Connection:</span>
            <div className="flex items-center gap-2">
              <div className={`w-3 h-3 rounded-full ${
                isConnected ? 'bg-green-400 animate-pulse' : 'bg-red-400'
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
              disabled={!isConnected}
              className={`relative p-6 rounded-full transition-all duration-300 transform hover:scale-105 ${
                isListening 
                  ? 'bg-red-500 hover:bg-red-600 shadow-red-500/50' 
                  : 'bg-blue-500 hover:bg-blue-600 shadow-blue-500/50'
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
              className="p-6 rounded-full bg-purple-500 hover:bg-purple-600 shadow-lg shadow-purple-500/50 transition-all duration-300 transform hover:scale-105"
            >
              <VolumeX className="w-8 h-8 text-white" />
            </button>
          </div>

          {/* Status Indicator */}
          <div className="text-center mb-6">
            {isListening && (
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
                Assistant response:
              </h3>
              <p className="text-green-200">{response}</p>
            </div>
          )}

          {/* Instructions */}
          <div className="mt-8 text-center">
            <p className="text-blue-300 text-sm">
              {!isConnected 
                ? "Connecting to backend..." 
                : "Click the microphone and say something like: 'Schedule a meeting with John tomorrow at 3 PM'"
              }
            </p>
          </div>
        </div>
      </div>
    </div>
  );
};

export default VoiceCalendarAgent;