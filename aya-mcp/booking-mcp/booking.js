/**
 * Booking MCP
 * 
 * This MCP handles travel bookings (flights, hotels) with crypto payments.
 * It integrates with Booking.com and Hotels.com APIs.
 */
const axios = require('axios');
const CryptoPaymentHook = require('../server/cryptoPaymentHook');
const Comput3 = require('../server/comput3');
require('dotenv').config();

class BookingMCP {
  constructor(walletProvider) {
    this.walletProvider = walletProvider;
    this.paymentHook = new CryptoPaymentHook(walletProvider);
    this.retryDelays = [1000, 2000, 4000]; // Exponential backoff: 1s, 2s, 4s
    this.bookingHistory = new Map(); // Store booking history for cancellations
    this.comput3 = new Comput3();
  }

  /**
   * Book a flight based on natural language prompt
   * @param {string} prompt - User's natural language request
   * @param {Object} userDetails - User preferences and payment details
   * @returns {Object} Booking confirmation
   */
  async bookFlight(prompt, userDetails) {
    try {
      // Parse user intent from prompt
      console.log('Parsing prompt:', prompt);
      const intent = await this.comput3.parsePrompt(prompt);
      console.log('Extracted intent:', intent);

      // Extract key information - ensure we have fallbacks in case properties are undefined
      let destination, origin, dates;
      
      // First, check if intent has the destination and dates
      if (intent.parameters) {
        destination = intent.parameters.destination;
        origin = intent.parameters.origin;
        dates = intent.parameters.dates;
      }
      
      // If not found in parameters, try direct properties
      if (!destination) destination = intent.destination;
      if (!origin) origin = intent.origin;
      if (!dates) dates = intent.dates;
      
      // If still not found, try to extract from the prompt directly
      if (!destination || !dates) {
        console.log('Trying to extract information directly from prompt...');
        
        // Extract destination
        const destinationMatch = prompt.match(/to\s+([A-Za-z\s]+?)(?:\s+on|\s+from|\s+for|\s+returning|,|$)/i);
        if (destinationMatch && !destination) {
          destination = destinationMatch[1].trim();
          console.log('Extracted destination from prompt:', destination);
        }
        
        // Extract origin
        const originMatch = prompt.match(/from\s+([A-Za-z\s]+?)\s+to/i);
        if (originMatch && !origin) {
          origin = originMatch[1].trim();
          console.log('Extracted origin from prompt:', origin);
        }
        
        // Extract dates
        const datePattern = /(?:on|for|from|between)?\s+([A-Za-z]+\s+\d{1,2}(?:st|nd|rd|th)?,?\s+\d{4}|(?:\d{1,2}[-/]\d{1,2}[-/]\d{2,4}))\s*(?:(?:and|to|until|returning|through|-)?\s+([A-Za-z]+\s+\d{1,2}(?:st|nd|rd|th)?,?\s+\d{4}|(?:\d{1,2}[-/]\d{1,2}[-/]\d{2,4})))?/i;
        const dateMatch = prompt.match(datePattern);
        
        if (dateMatch && (!dates || !dates.departure)) {
          // If we have dates, use them
          const departureDate = dateMatch[1];
          const returnDate = dateMatch[2];
          
          dates = {
            departure: departureDate,
            return: returnDate
          };
          
          console.log('Extracted dates from prompt:', dates);
        }
      }
      
      // If we still don't have a destination or dates, ask for them
      if (!destination) {
        throw new Error('Please provide a destination for your flight.');
      }
      
      if (!dates || !dates.departure) {
        throw new Error('Please provide travel dates for your flight.');
      }

      // Call Booking.com API with retry logic
      const flightOptions = await this.callWithRetry(() => this.searchFlights({
        origin: origin || 'auto', // Use user's location if not specified
        destination,
        dates,
        budget: intent.parameters?.budget || intent.budget,
        airline: intent.parameters?.airline || intent.airline
      }));

      if (!flightOptions || flightOptions.length === 0) {
        throw new Error('No flights found matching your criteria. Try different dates or destinations.');
      }

      // Present options to user and get selection
      console.log('Presenting flight options to user');
      const selectedFlight = await this.comput3.presentOptions(flightOptions, userDetails);
      console.log('User selected flight:', selectedFlight);

      // Prepare crypto payment
      const paymentDetails = {
        chain: userDetails.preferredChain || 'ethereum',
        token: userDetails.preferredToken || 'USDC',
        amount: selectedFlight.price.toString(),
        recipient: process.env.PAYMENT_RECEIVER
      };
      
      console.log('Preparing payment:', paymentDetails);
      const txDetails = await this.paymentHook.prepareTransaction(paymentDetails);
      
      // Show transaction details to user for approval
      console.log('Transaction details for approval:', txDetails.displayInfo);
      
      // In a real app, we would wait for user approval here
      // For demo purposes, we'll assume the user approved
      const userApproved = true;
      
      // Execute transaction if approved
      if (userApproved) {
        console.log('Executing transaction');
        const paymentResult = await this.paymentHook.executeTransaction(txDetails, userApproved);
        console.log('Payment result:', paymentResult);
        
        // Confirm booking with Booking.com
        const bookingConfirmation = await this.confirmBooking({
          flightId: selectedFlight.id,
          paymentDetails: {
            txHash: paymentResult.txHash,
            amount: paymentDetails.amount,
            token: paymentDetails.token
          },
          userDetails
        });
        
        // Generate natural language response
        const response = await this.comput3.generateResponse({
          bookingId: bookingConfirmation.bookingId,
          flight: selectedFlight,
          payment: paymentResult
        }, 'flight_booking');
        
        // Store booking info in history for potential cancellation
        const bookingInfo = {
          type: 'flight',
          bookingId: bookingConfirmation.bookingId,
          confirmationCode: bookingConfirmation.confirmationCode,
          details: selectedFlight,
          paymentDetails: {
            txHash: paymentResult.txHash,
            amount: paymentDetails.amount,
            token: paymentDetails.token
          }
        };
        this.bookingHistory.set(bookingConfirmation.bookingId, bookingInfo);
        
        return {
          success: true,
          bookingId: bookingConfirmation.bookingId,
          txHash: paymentResult.txHash,
          details: selectedFlight,
          message: response
        };
      } else {
        throw new Error('Transaction rejected by user');
      }
    } catch (error) {
      console.error('Error in bookFlight:', error);
      throw error;
    }
  }

  /**
   * Book a hotel based on natural language prompt
   * @param {string} prompt - User's natural language request
   * @param {Object} userDetails - User preferences and payment details
   * @returns {Object} Booking confirmation
   */
  async bookHotel(prompt, userDetails) {
    try {
      // Parse user intent from prompt
      console.log('Parsing prompt for hotel booking:', prompt);
      const intent = await this.comput3.parsePrompt(prompt);
      console.log('Extracted hotel intent:', intent);
      
      // Extract key information with fallbacks
      let destination, checkIn, checkOut, guests, amenities, priceRange;
      
      // First, check if intent has the needed properties in parameters
      if (intent.parameters) {
        destination = intent.parameters.destination;
        checkIn = intent.parameters.checkIn;
        checkOut = intent.parameters.checkOut;
        guests = intent.parameters.guests;
        amenities = intent.parameters.amenities;
        priceRange = intent.parameters.priceRange;
      }
      
      // If not found in parameters, try direct properties
      if (!destination) destination = intent.destination;
      if (!checkIn) checkIn = intent.checkIn;
      if (!checkOut) checkOut = intent.checkOut;
      if (!guests) guests = intent.guests;
      if (!amenities) amenities = intent.amenities;
      if (!priceRange) priceRange = intent.priceRange;
      
      // If still not found, try to extract from the prompt directly
      if (!destination || !checkIn || !checkOut) {
        console.log('Trying to extract hotel information directly from prompt...');
        
        // Extract destination
        const destinationMatch = prompt.match(/(?:in|at|to)\s+([A-Za-z\s]+?)(?:\s+(?:on|from|for|starting|beginning|checking|check-in|between)|,|$)/i);
        if (destinationMatch && !destination) {
          destination = destinationMatch[1].trim();
          console.log('Extracted hotel destination from prompt:', destination);
        }
        
        // Extract dates
        const datePattern = /(?:on|for|from|between|starting|beginning|check-in|checking in)?\s+([A-Za-z]+\s+\d{1,2}(?:st|nd|rd|th)?,?\s+\d{4}|(?:\d{1,2}[-/]\d{1,2}[-/]\d{2,4}))\s*(?:(?:and|to|until|through|check-out|checking out|-)?\s+([A-Za-z]+\s+\d{1,2}(?:st|nd|rd|th)?,?\s+\d{4}|(?:\d{1,2}[-/]\d{1,2}[-/]\d{2,4})))?/i;
        const dateMatch = prompt.match(datePattern);
        
        if (dateMatch) {
          if (!checkIn) checkIn = dateMatch[1];
          if (!checkOut) checkOut = dateMatch[2];
          console.log('Extracted hotel dates from prompt:', { checkIn, checkOut });
        }
      }
      
      // If we still don't have essential information, ask for it
      if (!destination) {
        throw new Error('Please provide a destination for your hotel booking.');
      }
      
      if (!checkIn || !checkOut) {
        throw new Error('Please provide check-in and check-out dates for your hotel booking.');
      }

      // Call Hotels.com API with retry logic
      const hotelOptions = await this.callWithRetry(() => this.searchHotels({
        destination,
        checkIn,
        checkOut,
        guests: guests || 1,
        amenities: amenities || [],
        priceRange
      }));

      if (!hotelOptions || hotelOptions.length === 0) {
        throw new Error('No hotels found matching your criteria. Try different dates or destinations.');
      }

      // Present options to user and get selection
      const selectedHotel = await this.comput3.presentOptions(hotelOptions, userDetails);

      // Prepare crypto payment
      const paymentDetails = {
        chain: userDetails.preferredChain || 'ethereum',
        token: userDetails.preferredToken || 'USDC',
        amount: selectedHotel.price.toString(),
        recipient: process.env.PAYMENT_RECEIVER
      };
      
      const txDetails = await this.paymentHook.prepareTransaction(paymentDetails);
      
      // In a real app, we would wait for user approval here
      // For demo purposes, we'll assume the user approved
      const userApproved = true;
      
      // Execute transaction if approved
      if (userApproved) {
        const paymentResult = await this.paymentHook.executeTransaction(txDetails, userApproved);
        
        // Confirm booking with Hotels.com
        const bookingConfirmation = await this.confirmHotelBooking({
          hotelId: selectedHotel.id,
          roomId: selectedHotel.roomId,
          paymentDetails: {
            txHash: paymentResult.txHash,
            amount: paymentDetails.amount,
            token: paymentDetails.token
          },
          userDetails,
          stay: {
            checkIn,
            checkOut,
            guests
          }
        });
        
        // Generate natural language response
        const response = await this.comput3.generateResponse({
          bookingId: bookingConfirmation.bookingId,
          hotel: selectedHotel,
          payment: paymentResult
        }, 'hotel_booking');
        
        // Store booking info in history for potential cancellation
        const bookingInfo = {
          type: 'hotel',
          bookingId: bookingConfirmation.bookingId,
          confirmationCode: bookingConfirmation.confirmationCode,
          details: selectedHotel,
          paymentDetails: {
            txHash: paymentResult.txHash,
            amount: paymentDetails.amount,
            token: paymentDetails.token
          },
          stay: {
            checkIn,
            checkOut,
            guests
          }
        };
        this.bookingHistory.set(bookingConfirmation.bookingId, bookingInfo);
        
        return {
          success: true,
          bookingId: bookingConfirmation.bookingId,
          txHash: paymentResult.txHash,
          details: selectedHotel,
          message: response
        };
      } else {
        throw new Error('Transaction rejected by user');
      }
    } catch (error) {
      console.error('Error in bookHotel:', error);
      throw error;
    }
  }

  /**
   * Cancel a previously booked flight or hotel
   * @param {string} prompt - User's natural language request
   * @param {Object} userDetails - User preferences and payment details
   * @returns {Object} Cancellation confirmation
   */
  async cancelBooking(prompt, userDetails) {
    try {
      console.log('Processing cancellation request:', prompt);
      
      // Extract booking ID from prompt
      const bookingIdMatch = prompt.match(/(?:booking|reservation|confirmation|reference)\s*(?:id|number|#)?\s*:?\s*([A-Z]+\d+)/i) || 
                             prompt.match(/([A-Z]+\d+)/);
      
      let bookingId;
      
      // If we found a booking ID in the prompt, use it
      if (bookingIdMatch && bookingIdMatch[1]) {
        bookingId = bookingIdMatch[1];
        console.log('Found booking ID in prompt:', bookingId);
      } else {
        // If no booking ID found, check if the prompt mentions cancelling "the booking" or similar
        const cancelMatch = prompt.match(/cancel(?:lation)?(?:\s+(?:my|the|this|that|recent|last|latest|above))?\s+(?:flight|booking|reservation|ticket|trip|hotel)/i);
        
        // If it's a general cancellation request, try to find the most recent booking
        if (cancelMatch) {
          console.log('General cancellation request detected, looking for most recent booking');
          
          // Get all bookings from history and find the most recent one
          if (this.bookingHistory.size > 0) {
            // Get the last added booking (most recent)
            bookingId = Array.from(this.bookingHistory.keys()).pop();
            console.log('Using most recent booking ID:', bookingId);
          } else {
            throw new Error('No booking history found. Please provide a booking ID to cancel.');
          }
        } else {
          throw new Error('Please provide a booking ID to cancel or specify which booking you want to cancel.');
        }
      }
      
      // Find the booking in our history
      const booking = this.bookingHistory.get(bookingId);
      
      if (!booking) {
        throw new Error(`Booking with ID ${bookingId} not found. Please check the ID and try again.`);
      }
      
      console.log(`Found booking to cancel:`, booking);
      
      // Process refund - in a real system, this would interact with the payment system
      // For demo purposes, we'll simulate a successful refund
      const refundDetails = {
        originalTransaction: booking.paymentDetails.txHash,
        amount: booking.paymentDetails.amount,
        token: booking.paymentDetails.token,
        refundFee: (parseFloat(booking.paymentDetails.amount) * 0.1).toFixed(2) // 10% cancellation fee
      };
      
      // Call the appropriate cancellation method based on booking type
      let cancellationResult;
      if (booking.type === 'flight') {
        cancellationResult = await this.cancelFlightBooking(booking, refundDetails);
      } else if (booking.type === 'hotel') {
        cancellationResult = await this.cancelHotelBooking(booking, refundDetails);
      } else {
        throw new Error(`Unknown booking type: ${booking.type}`);
      }
      
      // Remove the booking from our history
      this.bookingHistory.delete(bookingId);
      
      // Generate natural language response
      const response = await this.comput3.generateResponse({
        bookingId: bookingId,
        cancellationId: cancellationResult.cancellationId,
        refundAmount: cancellationResult.refundAmount,
        refundToken: booking.paymentDetails.token,
        cancellationFee: refundDetails.refundFee,
        bookingType: booking.type
      }, 'booking_cancellation');
      
      return {
        success: true,
        cancellationId: cancellationResult.cancellationId,
        refundAmount: cancellationResult.refundAmount,
        message: response
      };
    } catch (error) {
      console.error('Error in cancelBooking:', error);
      throw error;
    }
  }
  
  /**
   * Cancel a flight booking
   * @param {Object} booking - Booking details
   * @param {Object} refundDetails - Refund information
   * @returns {Object} Cancellation confirmation
   * @private
   */
  async cancelFlightBooking(booking, refundDetails) {
    try {
      console.log('Cancelling flight booking:', booking.bookingId);
      
      // In a real system, this would call the airline's cancellation API
      // For a hackathon, we'll simulate a successful cancellation
      
      // Calculate refund amount (original amount minus cancellation fee)
      const refundAmount = (parseFloat(booking.paymentDetails.amount) - parseFloat(refundDetails.refundFee)).toFixed(2);
      
      // Generate mock cancellation confirmation
      const cancellationId = 'CN' + Math.floor(Math.random() * 1000000);
      
      return {
        cancellationId,
        refundAmount,
        status: 'completed'
      };
    } catch (error) {
      console.error('Error cancelling flight booking:', error);
      throw new Error('Failed to cancel flight booking. Please try again later.');
    }
  }
  
  /**
   * Cancel a hotel booking
   * @param {Object} booking - Booking details
   * @param {Object} refundDetails - Refund information
   * @returns {Object} Cancellation confirmation
   * @private
   */
  async cancelHotelBooking(booking, refundDetails) {
    try {
      console.log('Cancelling hotel booking:', booking.bookingId);
      
      // In a real system, this would call the hotel's cancellation API
      // For a hackathon, we'll simulate a successful cancellation
      
      // Calculate refund amount (original amount minus cancellation fee)
      const refundAmount = (parseFloat(booking.paymentDetails.amount) - parseFloat(refundDetails.refundFee)).toFixed(2);
      
      // Generate mock cancellation confirmation
      const cancellationId = 'CN' + Math.floor(Math.random() * 1000000);
      
      return {
        cancellationId,
        refundAmount,
        status: 'completed'
      };
    } catch (error) {
      console.error('Error cancelling hotel booking:', error);
      throw new Error('Failed to cancel hotel booking. Please try again later.');
    }
  }

  /**
   * Search for flights using Booking.com API
   * @param {Object} params - Search parameters
   * @returns {Array} Flight options
   * @private
   */
  async searchFlights(params) {
    try {
      // For a hackathon, we'll use mock data instead of calling the real API
      console.log('Search parameters:', params);
      
      // Generate departure date if it wasn't provided
      const departureDate = params.dates?.departure || new Date(Date.now() + 7 * 24 * 60 * 60 * 1000).toISOString().split('T')[0];
      const returnDate = params.dates?.return || new Date(Date.now() + 14 * 24 * 60 * 60 * 1000).toISOString().split('T')[0];
      
      // Create mock flight data
      const mockFlights = [
        {
          id: 'FL' + Math.floor(Math.random() * 100000),
          airline: 'Aya Airways',
          origin: params.origin || 'SFO',
          destination: params.destination || 'NYC',
          departure: `${departureDate}T08:30:00`,
          arrival: `${departureDate}T16:45:00`,
          duration: 375, // in minutes
          stops: 0,
          price: params.budget ? Math.min(params.budget * 0.9, 350) : 350,
          currency: 'USD'
        },
        {
          id: 'FL' + Math.floor(Math.random() * 100000),
          airline: 'Blockchain Airlines',
          origin: params.origin || 'SFO',
          destination: params.destination || 'NYC',
          departure: `${departureDate}T11:15:00`,
          arrival: `${departureDate}T19:30:00`,
          duration: 375,
          stops: 1,
          price: params.budget ? Math.min(params.budget * 0.8, 310) : 310,
          currency: 'USD'
        },
        {
          id: 'FL' + Math.floor(Math.random() * 100000),
          airline: 'Crypto Express',
          origin: params.origin || 'SFO',
          destination: params.destination || 'NYC',
          departure: `${departureDate}T16:45:00`,
          arrival: `${departureDate}T01:00:00`,
          duration: 390,
          stops: 0,
          price: params.budget ? Math.min(params.budget * 0.7, 285) : 285,
          currency: 'USD'
        }
      ];
      
      // If an airline preference was provided, prioritize that airline
      if (params.airline) {
        const airlineIndex = mockFlights.findIndex(
          flight => flight.airline.toLowerCase().includes(params.airline.toLowerCase())
        );
        
        if (airlineIndex === -1) {
          // If the preferred airline isn't in our mock data, update one of them
          mockFlights[0].airline = params.airline;
          // Make it slightly cheaper to encourage selection
          mockFlights[0].price = Math.min(mockFlights[1].price * 0.95, mockFlights[0].price);
        }
      }
      
      return mockFlights;
    } catch (error) {
      console.error('Error searching flights:', error);
      throw new Error('Failed to search for flights. Please try again later.');
    }
  }

  /**
   * Search for hotels using Hotels.com API
   * @param {Object} params - Search parameters
   * @returns {Array} Hotel options
   * @private
   */
  async searchHotels(params) {
    try {
      // For a hackathon, we'll use mock data instead of calling the real API
      console.log('Hotel search parameters:', params);
      
      // Create mock hotel data based on the destination
      const destination = params.destination || 'New York';
      const checkIn = params.checkIn || new Date().toISOString().split('T')[0];
      const checkOut = params.checkOut || new Date(Date.now() + 3 * 24 * 60 * 60 * 1000).toISOString().split('T')[0];
      
      // Calculate number of nights
      const nights = Math.ceil((new Date(checkOut) - new Date(checkIn)) / (24 * 60 * 60 * 1000));
      
      // Create mock hotel options
      const mockHotels = [
        {
          id: 'HT' + Math.floor(Math.random() * 100000),
          name: `${destination} Blockchain Resort`,
          address: `123 Crypto Avenue, ${destination}, USA`,
          stars: 4.5,
          roomId: 'RM' + Math.floor(Math.random() * 10000),
          roomType: 'Deluxe King Suite',
          price: params.priceRange?.max ? Math.min(params.priceRange.max * 0.9, 189 * nights) : 189 * nights,
          currency: 'USD',
          amenities: ['Free WiFi', 'Pool', 'Fitness Center', 'Restaurant', 'Bar'],
          images: [
            'https://example.com/hotel1_image1.jpg',
            'https://example.com/hotel1_image2.jpg',
            'https://example.com/hotel1_image3.jpg'
          ]
        },
        {
          id: 'HT' + Math.floor(Math.random() * 100000),
          name: `Crypto Plaza ${destination}`,
          address: `456 Blockchain Blvd, ${destination}, USA`,
          stars: 4,
          roomId: 'RM' + Math.floor(Math.random() * 10000),
          roomType: 'Premium Queen Room',
          price: params.priceRange?.max ? Math.min(params.priceRange.max * 0.8, 159 * nights) : 159 * nights,
          currency: 'USD',
          amenities: ['Free WiFi', 'Parking', 'Fitness Center', 'Breakfast Included'],
          images: [
            'https://example.com/hotel2_image1.jpg',
            'https://example.com/hotel2_image2.jpg',
            'https://example.com/hotel2_image3.jpg'
          ]
        },
        {
          id: 'HT' + Math.floor(Math.random() * 100000),
          name: `Web3 Suites ${destination}`,
          address: `789 Token Street, ${destination}, USA`,
          stars: 3.5,
          roomId: 'RM' + Math.floor(Math.random() * 10000),
          roomType: 'Standard Double Room',
          price: params.priceRange?.max ? Math.min(params.priceRange.max * 0.7, 129 * nights) : 129 * nights,
          currency: 'USD',
          amenities: ['Free WiFi', 'Room Service', 'Business Center'],
          images: [
            'https://example.com/hotel3_image1.jpg',
            'https://example.com/hotel3_image2.jpg',
            'https://example.com/hotel3_image3.jpg'
          ]
        }
      ];
      
      // Filter hotels by amenities if specified
      if (params.amenities && params.amenities.length > 0) {
        for (const hotel of mockHotels) {
          // Add any requested amenities to make sure there's a match
          params.amenities.forEach(amenity => {
            if (!hotel.amenities.includes(amenity)) {
              hotel.amenities.push(amenity);
            }
          });
        }
      }
      
      return mockHotels;
    } catch (error) {
      console.error('Error searching hotels:', error);
      throw new Error('Failed to search for hotels. Please try again later.');
    }
  }

  /**
   * Confirm a flight booking with Booking.com
   * @param {Object} params - Booking parameters
   * @returns {Object} Booking confirmation
   * @private
   */
  async confirmBooking(params) {
    try {
      // For a hackathon, we'll simulate a successful booking confirmation
      console.log('Confirming flight booking with parameters:', params);
      
      // Generate mock booking confirmation
      const bookingId = 'BK' + Math.floor(Math.random() * 1000000);
      const confirmationCode = Math.random().toString(36).substring(2, 10).toUpperCase();
      
      return {
        bookingId: bookingId,
        confirmationCode: confirmationCode,
        status: 'confirmed'
      };
    } catch (error) {
      console.error('Error confirming booking:', error);
      throw new Error('Failed to confirm booking. Please contact support with your transaction hash.');
    }
  }

  /**
   * Confirm a hotel booking with Hotels.com
   * @param {Object} params - Booking parameters
   * @returns {Object} Booking confirmation
   * @private
   */
  async confirmHotelBooking(params) {
    try {
      // For a hackathon, we'll simulate a successful booking confirmation
      console.log('Confirming hotel booking with parameters:', params);
      
      // Generate mock booking confirmation
      const bookingId = 'HB' + Math.floor(Math.random() * 1000000);
      const confirmationCode = Math.random().toString(36).substring(2, 10).toUpperCase();
      
      return {
        bookingId: bookingId,
        confirmationCode: confirmationCode,
        status: 'confirmed'
      };
    } catch (error) {
      console.error('Error confirming hotel booking:', error);
      throw new Error('Failed to confirm hotel booking. Please contact support with your transaction hash.');
    }
  }

  /**
   * Call a function with retry logic using exponential backoff
   * @param {Function} fn - The function to call
   * @returns {any} The function result
   * @private
   */
  async callWithRetry(fn) {
    let lastError;
    
    for (let i = 0; i <= this.retryDelays.length; i++) {
      try {
        return await fn();
      } catch (error) {
        lastError = error;
        console.log(`Attempt ${i + 1} failed, retrying in ${this.retryDelays[i]}ms...`);
        
        if (i < this.retryDelays.length) {
          await new Promise(resolve => setTimeout(resolve, this.retryDelays[i]));
        }
      }
    }
    
    throw lastError;
  }
}

module.exports = BookingMCP;
